// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { AccessibilityActionEvent } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PlayDrawerMenuRow } from '../../play-drawer/play-drawer-menu-rows';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { useLogMenu } from '../use-log-menu';

const { phone, open } = vi.hoisted(() => ({
  open: vi.fn(),
  phone: { archive: null as { owner: string; current: () => boolean } | null },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../open-attempts', () => ({ openAttempts: open }));

const ascent = {
  uuid: 't1',
  boardType: 'kilter',
  climbUuid: 'c1',
  climbName: 'The ridge',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  sessionId: 's1',
} as LogbookGroupUnit;
const run = vi.fn();
const rows = (['tick', 'editEntry', 'share'] as const).map((id): PlayDrawerMenuRow => ({
  id,
  label: id,
  run: () => run(id),
}));
const menu = {
  rows,
  menuKey: 'climb',
  onSelectIndex: vi.fn(),
  accessibilityActions: rows.map(({ id, label }) => ({ name: id, label })),
  onAccessibilityAction: vi.fn(),
};
const speak = (actionName: string) => ({ nativeEvent: { actionName } }) as AccessibilityActionEvent;
const show = (log = ascent, isOwn = true, over = menu, onOpenSocial?: (log: LogbookGroupUnit) => void) =>
  renderHook(() => useLogMenu(over, log, isOwn, onOpenSocial)).result;

beforeEach(() => {
  vi.clearAllMocks();
  phone.archive = { owner: 'me', current: () => true };
});

it('puts the videos of a log after Edit, by touch and by screen reader', () => {
  const result = show();
  expect(result.current.rows.map(({ id }) => id)).toEqual(['tick', 'editEntry', 'attempts', 'share']);
  expect(result.current.accessibilityActions[2]).toEqual({ name: 'attempts', label: 'attempts.add' });
  expect(result.current.menuKey).not.toBe(menu.menuKey);
  act(() => result.current.onSelectIndex(2));
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ tickUuid: 't1', sessionId: 's1' }), 'me');
  act(() => result.current.onAccessibilityAction(speak('attempts')));
  expect(open).toHaveBeenCalledTimes(2);
  act(() => result.current.onSelectIndex(3));
  expect(run).toHaveBeenCalledWith('share');
  act(() => result.current.onAccessibilityAction(speak('share')));
  expect(menu.onAccessibilityAction).toHaveBeenCalledTimes(1);
});

it('opens the climb for combined repeats, because no single log stands for them', () => {
  const result = show({ ...ascent, groupItems: [ascent, { ...ascent, uuid: 't2' }] });
  expect(result.current.rows[2].label).toBe('attempts.title');
  act(() => result.current.rows[2].run());
  expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ tickUuid: null }), 'me');
});

it('leaves every other menu alone', () => {
  expect(show(ascent, false).current).toBe(menu);
  expect(show({ ...ascent, uuid: 'temp-1' }).current).toBe(menu);
  const empty = { ...menu, rows: [] };
  expect(show(ascent, true, empty).current).toBe(empty);
  phone.archive = null;
  expect(show().current).toBe(menu);
});

it('has the likes and comments of anybody’s log, after its videos on their own', () => {
  const openSocial = vi.fn();
  const own = show(ascent, true, menu, openSocial).current;
  expect(own.rows.map(({ id }) => id)).toEqual(['tick', 'editEntry', 'attempts', 'logSocial', 'share']);
  const theirs = show(ascent, false, menu, openSocial).current;
  expect(theirs.rows.map(({ id }) => id)).toEqual(['tick', 'editEntry', 'logSocial', 'share']);
  act(() => theirs.onSelectIndex(2));
  act(() => theirs.onAccessibilityAction(speak('logSocial')));
  expect(openSocial.mock.calls).toEqual([[ascent], [ascent]]);
});

it('has no likes and comments for a log that the server does not have yet', () => {
  expect(show({ ...ascent, uuid: 'temp-1' }, true, menu, vi.fn()).current).toBe(menu);
});
