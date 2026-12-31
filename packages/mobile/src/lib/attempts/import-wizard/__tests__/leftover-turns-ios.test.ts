import { beforeEach, expect, it, vi } from 'vitest';

// The one of the app, on an iPhone: what counts as another check at work, and what a Stop holds up.

const app = vi.hoisted(() => ({
  scan: { isRunning: false, run: null as { status?: string; isPaused?: boolean } | null },
  run: null as { id: string; phase: string } | null,
  listeners: new Set<() => void>(),
  read: vi.fn(),
}));
const subscribe = vi.hoisted(() => (listener: () => void) => {
  app.listeners.add(listener);
  return () => void app.listeners.delete(listener);
});
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios' },
}));
vi.mock('expo-battery', () => ({
  isLowPowerModeEnabledAsync: async () => false,
  addLowPowerModeListener: () => ({ remove: () => {} }),
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../can-split', () => ({ canFindTries: () => true, canSplit: () => true }));
vi.mock('../../ending-scan-engine', () => ({ endingScan: { state: () => app.scan, subscribe } }));
vi.mock('../../import-pipeline/pipeline', () => ({
  importPipeline: {
    snapshot: () => app.run,
    stoppedRun: () => (app.run?.phase === 'stopped' ? app.run.id : null),
    subscribe,
  },
}));
vi.mock('../../read-ending', () => ({ readTurns: app.read }));

import type { Archive } from '../../archive';
import { film } from '../../check-questions/__tests__/import';
import { leftoverTurns } from '../leftover-turns';

const settle = () => new Promise((resolve) => setTimeout(resolve));
const change = async (over: Partial<Pick<typeof app, 'scan' | 'run'>>) => {
  Object.assign(app, over);
  [...app.listeners].forEach((listener) => listener());
  await settle();
};
const idle = { scan: { isRunning: false, run: null }, run: null };
beforeEach(() => {
  Object.assign(app, idle);
  app.read.mockReset().mockResolvedValue({ breaks: [] });
});
/** Check opens with one long video that no import is at work on. */
async function openCheck() {
  const archive = { current: () => true } as unknown as Archive;
  const hide = leftoverTurns!.show();
  leftoverTurns!.bring(archive, [film('old', 0, { durationMs: 90_000 })]);
  await settle();
  return hide;
}

it.each([
  ['the check of how videos end reads', { scan: { isRunning: true, run: null } }],
  ['that check was stopped', { scan: { isRunning: false, run: { status: 'stopped' } } }],
  ['that check is paused', { scan: { isRunning: false, run: { status: 'running', isPaused: true } } }],
  ['an import brings videos in', { run: { id: 'run', phase: 'copying' } }],
  ['an import looks at how its videos end', { run: { id: 'run', phase: 'checking' } }],
  ['an import was stopped', { run: { id: 'run', phase: 'stopped' } }],
])('reads nothing while %s, and goes on after it', async (_, state) => {
  Object.assign(app, state);
  const hide = await openCheck();
  expect(app.read).not.toHaveBeenCalled();
  await change(idle);
  expect(app.read).toHaveBeenCalledOnce();
  hide();
});

it.each(['ready', 'needs-look', 'waiting', 'failed'])('reads beside an import that is %s', async (phase) => {
  Object.assign(app, { run: { id: 'run', phase } });
  const hide = await openCheck();
  expect(app.read).toHaveBeenCalledOnce();
  hide();
});

it('reads after a Stop of the import once they ask for a check', async () => {
  Object.assign(app, { run: { id: 'run', phase: 'stopped' } });
  const hide = await openCheck();
  expect(app.read).not.toHaveBeenCalled();
  leftoverTurns!.ask();
  await settle();
  expect(app.read).toHaveBeenCalledOnce();
  hide();
});
