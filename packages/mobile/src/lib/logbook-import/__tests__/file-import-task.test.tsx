// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import type { ImportResult } from '@boardsesh/shared-schema';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('../../long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-router', () => ({ router: { dismissTo: () => {} } }));

import { longTasks } from '../../long-tasks/registry';
import { useFileImportTask } from '../use-file-import-task';

type Dialog = Parameters<typeof useFileImportTask>[0];
const none = { failed: 0, skipped: 0, imported: 0 };
const result = {
  climbs: none,
  ascents: { ...none, imported: 12 },
  attempts: none,
  circuits: none,
} as unknown as ImportResult;
const PICKING: Dialog = { brand: 'kilter', phase: 'preview', step: null, result: null, fileError: null };
const show = (dialog: Dialog) => renderHook(useFileImportTask, { initialProps: dialog });
const ID = 'file-logbook-import:kilter';

beforeEach(() => {
  flag.isOn = true;
  longTasks.setOwner('alex');
});
afterEach(cleanup);

it('has a row from Import on, and until the dialog is closed', () => {
  const { rerender } = show(PICKING);
  expect(longTasks.ids()).toEqual([]);
  rerender({ ...PICKING, phase: 'importing' });
  expect(longTasks.get(ID)).toMatchObject({ state: { is: 'running' }, home: { path: '/settings/integrations' } });
  rerender({ ...PICKING, phase: 'complete', result });
  expect(longTasks.get(ID)?.state).toMatchObject({ is: 'done', result: { params: { count: 12 } } });
  rerender({ ...PICKING, brand: null, phase: null });
  expect(longTasks.ids()).toEqual([]);
});

it('says that it failed on its way in, and nothing of a file that was wrong', () => {
  const { rerender } = show({ ...PICKING, phase: 'error', fileError: 'Not an export' });
  expect(longTasks.ids()).toEqual([]);
  rerender({ ...PICKING, phase: 'error' });
  expect(longTasks.get(ID)?.state.is).toBe('failed');
});

it('has no row with the flag off', () => {
  flag.isOn = false;
  show({ ...PICKING, phase: 'importing' });
  expect(longTasks.ids()).toEqual([]);
});
