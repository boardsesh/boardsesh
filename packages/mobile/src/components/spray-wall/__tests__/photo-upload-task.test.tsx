// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('expo-router', () => ({ router: { dismissTo: () => {} } }));

import { longTasks } from '../../../lib/long-tasks/registry';
import { SENT_SHOWS_MS, usePhotoUploadTask } from '../use-photo-upload-task';

type State = Parameters<typeof usePhotoUploadTask>[0];
const IDLE = { running: false, progress: null, error: null, final: false, attempts: 0 };
const state = (upload: object, draft: object | null = null) =>
  ({ wall: null, draft, upload: { ...IDLE, ...upload } }) as unknown as State;
const ID = 'spray-photo-upload:photo';
const retry = vi.fn();
const show = (first: State) =>
  renderHook((now: State) => usePhotoUploadTask(now, null, retry), { initialProps: first });

beforeEach(() => {
  flag.isOn = true;
  vi.useFakeTimers();
  retry.mockClear();
  longTasks.setOwner('alex');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('has a row from the first byte until shortly after the last, for every photo', () => {
  const { rerender } = show(state({}));
  expect(longTasks.ids()).toEqual([]);
  rerender(state({ running: true, attempts: 1, progress: 0.4 }));
  expect(longTasks.get(ID)).toMatchObject({ owner: 'alex', state: { is: 'running' } });
  rerender(state({ attempts: 1 }, { versionId: 'photo' }));
  expect(longTasks.get(ID)?.state.is).toBe('done');
  act(() => void vi.advanceTimersByTime(SENT_SHOWS_MS));
  expect(longTasks.ids()).toEqual([]);
  rerender(state({ running: true, attempts: 2, progress: 0.1 }, { versionId: 'photo' }));
  expect(longTasks.get(ID)?.state.is).toBe('running');
  rerender(state({ attempts: 2 }, { versionId: 'second' }));
  expect(longTasks.get(ID)?.state.is).toBe('done');
});

it('takes the row away when the wizard closes', () => {
  const { unmount } = show(state({ running: true, attempts: 1 }));
  unmount();
  expect(longTasks.ids()).toEqual([]);
});

it('sends it again from the row after it failed', () => {
  show(state({ attempts: 1, error: 'No signal' }));
  longTasks.actions(ID).retry?.();
  expect(retry).toHaveBeenCalledOnce();
});

it('says nothing about a photo that was there before', () => {
  show(state({}, { versionId: 'photo' }));
  expect(longTasks.ids()).toEqual([]);
});

it('has no row with the flag off', () => {
  flag.isOn = false;
  show(state({ running: true, attempts: 1 }));
  expect(longTasks.ids()).toEqual([]);
});
