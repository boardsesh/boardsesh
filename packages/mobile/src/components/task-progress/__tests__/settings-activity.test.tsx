// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({ getString: () => undefined, set: vi.fn(), remove: vi.fn(), getAllKeys: () => [] }),
}));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));

import { task } from '../../../lib/long-tasks/__tests__/task-fixture';
import { longTasks } from '../../../lib/long-tasks/registry';
import { useRunningNow } from '../use-running-now';
import { useSettingsActivity } from '../use-settings-activity';

const rows = () => renderHook(() => ({ home: useRunningNow(), settings: useSettingsActivity() })).result;
/** The summary tells at most four times a second. */
const tick = (change: () => void) =>
  act(() => {
    change();
    vi.advanceTimersByTime(1000);
  });
const catalogue = task('auto', { kind: 'board-download', origin: 'automatic' });

beforeEach(() => {
  vi.useFakeTimers();
  flag.isOn = true;
  longTasks.setOwner('alex');
});
afterEach(() => {
  cleanup();
  longTasks.forgetAccounts();
  vi.runAllTimers();
  vi.useRealTimers();
});

it('keeps a quiet way to the sheet for automatic work, with nothing on Home', () => {
  const result = rows();
  expect(result.current).toEqual({ home: null, settings: null });
  tick(() => longTasks.upsert(catalogue));
  expect(result.current).toEqual({ home: null, settings: { label: 'mobile.longTasks.sheet.title' } });
  tick(() => longTasks.upsert(task('mine')));
  expect(result.current.settings).toMatchObject({ label: 'mobile.longTasks.row.runningNow', count: 1 });
  expect(result.current.settings).toEqual(result.current.home);
});

it('shows nothing with the flag off, though the adapters fill the registry', () => {
  flag.isOn = false;
  const result = rows();
  // Automatic work alone doesn't go through `useRunningNow`, so its check of the flag is not enough.
  tick(() => longTasks.upsert(catalogue));
  expect(result.current.settings).toBeNull();
  tick(() => longTasks.upsert(task('mine')));
  expect(result.current.settings).toBeNull();
});
