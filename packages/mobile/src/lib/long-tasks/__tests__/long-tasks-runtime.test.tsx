// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SignedInAccount } from '../../../offline/offline-sync-adapter';

const app = vi.hoisted(() => ({
  auth: { isAuthenticated: false, isLoading: true },
  flag: undefined as boolean | undefined,
  uploadFlag: undefined as boolean | undefined,
  isFresh: false,
  overrides: { loaded: true, overrides: {} as Record<string, boolean | string> },
  isOn: true,
}));
const flagStore = vi.hoisted(() => ({ keepAnswer: vi.fn(), keepOverride: vi.fn() }));
const uploadFlagStore = vi.hoisted(() => ({ keepAnswer: vi.fn(), keepOverride: vi.fn() }));
const setOwner = vi.hoisted(() => vi.fn());
const readTaskOwner = vi.hoisted(() => vi.fn<() => Promise<SignedInAccount>>());
const credentials = vi.hoisted(() => new Set<(generation: number) => void>());
const appState = vi.hoisted(() => ({ tell: (_state: string) => {} }));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appState.tell = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => app.auth }));
// Still the account before, as right after a sign-in (#6824). Nothing here may go by it.
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'before' }) }));
vi.mock('../read-task-owner', () => ({ readTaskOwner }));
vi.mock('../../auth-store', () => ({
  subscribeAuthCredentialGenerationChanges: (listener: (generation: number) => void) => {
    credentials.add(listener);
    return () => credentials.delete(listener);
  },
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'native-video-upload' ? app.uploadFlag : app.flag),
  useFeatureFlagsFresh: () => app.isFresh,
}));
vi.mock('../../feature-flag-overrides', () => ({ useFeatureFlagOverrides: () => app.overrides }));
vi.mock('../long-tasks-flag', () => ({ isLongTasksOn: () => app.isOn, longTasksFlag: flagStore }));
vi.mock('../../video-post/native-upload-flag', () => ({ nativeUploadFlag: uploadFlagStore }));
vi.mock('../registry', () => ({ longTasks: { setOwner } }));
// The success tap has its own test in task-surfaces.
vi.mock('../use-task-completion-haptic', () => ({ useTaskCompletionHaptic: () => {} }));
const watcher = vi.hoisted(() => ({ leave: vi.fn(), watch: vi.fn() }));
vi.mock('../count-ended-tasks', () => ({ countEndedTasks: watcher.watch }));

import { LongTasksRuntime } from '../LongTasksRuntime';

beforeEach(() => {
  vi.clearAllMocks();
  watcher.watch.mockReturnValue(watcher.leave);
  readTaskOwner.mockReset();
  credentials.clear();
  Object.assign(app, {
    auth: { isAuthenticated: false, isLoading: true },
    flag: undefined,
    uploadFlag: undefined,
    isFresh: false,
    overrides: { loaded: true, overrides: {} },
    isOn: true,
  });
});

const signedIn = { isAuthenticated: true, isLoading: false };
const as = (userId: string): SignedInAccount => ({ status: 'signed-in', userId });
const settled = () => act(async () => {});
const credentialsChange = () => act(async () => credentials.forEach((tell) => tell(1)));

it('names the account of the token, not the one a cache still holds', async () => {
  readTaskOwner.mockResolvedValue(as('alex'));
  const { rerender } = render(<LongTasksRuntime />);
  await settled();
  expect(readTaskOwner).not.toHaveBeenCalled();
  app.auth = signedIn;
  rerender(<LongTasksRuntime />);
  await settled();
  app.auth = { isAuthenticated: false, isLoading: false };
  rerender(<LongTasksRuntime />);
  await settled();
  expect(setOwner.mock.calls).toEqual([['alex'], [null]]);
  expect(credentials.size).toBe(0);
});

it('drops an answer that newer credentials overtook', async () => {
  let answerFirst: (account: SignedInAccount) => void = () => {};
  readTaskOwner.mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)));
  readTaskOwner.mockResolvedValue(as('sam'));
  app.auth = signedIn;
  render(<LongTasksRuntime />);
  await credentialsChange();
  answerFirst(as('alex'));
  await settled();
  expect(setOwner.mock.calls).toEqual([['sam']]);
});

it('drops an answer that comes after they signed out', async () => {
  let answer: (account: SignedInAccount) => void = () => {};
  readTaskOwner.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  app.auth = signedIn;
  const { rerender } = render(<LongTasksRuntime />);
  app.auth = { isAuthenticated: false, isLoading: false };
  rerender(<LongTasksRuntime />);
  answer(as('alex'));
  await settled();
  expect(setOwner.mock.calls).toEqual([[null]]);
});

it('asks again on the next return to the app when the token could not be read', async () => {
  readTaskOwner.mockRejectedValueOnce(new Error('locked')).mockResolvedValue(as('alex'));
  app.auth = signedIn;
  render(<LongTasksRuntime />);
  await settled();
  expect(setOwner).not.toHaveBeenCalled();
  const comeBack = () => act(async () => appState.tell('active'));
  await comeBack();
  await comeBack();
  expect(setOwner.mock.calls).toEqual([['alex']]);
  expect(readTaskOwner).toHaveBeenCalledTimes(2);
});

it('names nobody for a token without an account', async () => {
  readTaskOwner.mockResolvedValue({ status: 'no-user-id' });
  app.auth = signedIn;
  render(<LongTasksRuntime />);
  await settled();
  expect(setOwner.mock.calls).toEqual([[null]]);
});

it('names the account in a launch with the flag off too, because the adapters always run', async () => {
  readTaskOwner.mockResolvedValue(as('alex'));
  Object.assign(app, { isOn: false, auth: signedIn });
  render(<LongTasksRuntime />);
  await settled();
  expect(setOwner.mock.calls).toEqual([['alex']]);
});

it('keeps only a fresh answer', () => {
  app.flag = true;
  const { rerender } = render(<LongTasksRuntime />);
  expect(flagStore.keepAnswer).not.toHaveBeenCalled();
  app.isFresh = true;
  rerender(<LongTasksRuntime />);
  expect(flagStore.keepAnswer.mock.calls).toEqual([[true]]);
});

it("keeps the tester's switch as theirs, not as what PostHog said", () => {
  Object.assign(app, { flag: true, isFresh: true, overrides: { loaded: false, overrides: {} } });
  const { rerender } = render(<LongTasksRuntime />);
  expect(flagStore.keepOverride).not.toHaveBeenCalled();
  app.overrides = { loaded: true, overrides: { 'long-tasks': true } };
  rerender(<LongTasksRuntime />);
  expect(flagStore.keepOverride.mock.calls).toEqual([[true]]);
  expect(flagStore.keepAnswer).not.toHaveBeenCalled();
  app.overrides = { loaded: true, overrides: {} };
  rerender(<LongTasksRuntime />);
  expect(flagStore.keepOverride).toHaveBeenLastCalledWith(null);
});

it('counts how tasks end for as long as it is mounted', () => {
  const { rerender, unmount } = render(<LongTasksRuntime />);
  rerender(<LongTasksRuntime />);
  expect(watcher.watch).toHaveBeenCalledTimes(1);
  unmount();
  expect(watcher.leave).toHaveBeenCalledTimes(1);
});

it("keeps the native uploader's answer apart from its own", () => {
  Object.assign(app, { flag: false, uploadFlag: true, isFresh: true });
  app.overrides = { loaded: true, overrides: { 'long-tasks': true } };
  render(<LongTasksRuntime />);
  expect(uploadFlagStore.keepAnswer.mock.calls).toEqual([[true]]);
  expect(uploadFlagStore.keepOverride.mock.calls).toEqual([[null]]);
  expect(flagStore.keepAnswer).not.toHaveBeenCalled();
});
