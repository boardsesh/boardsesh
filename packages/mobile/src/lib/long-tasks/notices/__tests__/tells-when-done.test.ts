import type { TaskRecord } from '@boardsesh/long-tasks';
import { beforeEach, expect, it, vi } from 'vitest';

const work = vi.hoisted(() => ({ canKeepRunning: true }));
vi.mock('../../../attempts/import-pipeline/flag', () => ({ isImportWizardOn: () => true }));
vi.mock('../../../background-work/shared-work', () => {
  const source = { isAvailable: () => work.canKeepRunning };
  return { downloadWork: source, postingWork: source, scanWork: source };
});
vi.mock('react-native-mmkv', () => ({ createMMKV: () => ({}) }));

import { failed, task } from '../../__tests__/task-fixture';
import { tellsWhenDone } from '../tells-when-done';

const onServer = { tier: { is: 'keeps-going', via: 'server' } } as const;

beforeEach(() => {
  work.canKeepRunning = true;
});

it.each<[string, TaskRecord, boolean]>([
  ['work that we tell about', task('a', { kind: 'board-download' }), true],
  ['work that is over', failed('a', { kind: 'board-download' }), false],
  ['work nobody asked for', task('a', { kind: 'board-download', origin: 'automatic' }), false],
  [
    'an import, whose push tells',
    task('a', { kind: 'logbook-import', notifyOnDone: 'failure-only', ...onServer }),
    true,
  ],
  ['an export, which nobody asks about while they are away', task('a', { kind: 'data-export', ...onServer }), false],
  ['posting, which has a notice of its own', task('a', { notifyOnDone: 'never' }), true],
  ['a check, which has one too', task('a', { kind: 'ending-scan', notifyOnDone: 'never' }), true],
  ['a board download, which has one too', task('a', { kind: 'board-download', notifyOnDone: 'never' }), true],
  [
    'a board nobody asked for',
    task('a', { kind: 'board-download', notifyOnDone: 'never', origin: 'automatic' }),
    false,
  ],
  ['an import of the wizard, which has one too', task('a', { kind: 'video-import', notifyOnDone: 'never' }), true],
  ['a kind without any', task('a', { kind: 'reel-export', notifyOnDone: 'never' }), false],
])('%s: %s', (_name, record, expected) => {
  expect(tellsWhenDone(record)).toBe(expected);
});

it('promises nothing for posting or a download on a phone that stops the app', () => {
  work.canKeepRunning = false;
  expect(tellsWhenDone(task('a', { kind: 'board-download', notifyOnDone: 'never' }))).toBe(false);
  expect(tellsWhenDone(task('a', { notifyOnDone: 'never' }))).toBe(false);
});
