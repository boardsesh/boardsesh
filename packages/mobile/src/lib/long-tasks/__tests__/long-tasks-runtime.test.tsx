// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  auth: { isAuthenticated: false, isLoading: true },
  userId: undefined as string | undefined,
  flag: undefined as boolean | undefined,
  isFresh: false,
  overrides: { loaded: true, overrides: {} as Record<string, boolean | string> },
  isOn: true,
}));
const flagStore = vi.hoisted(() => ({ keepAnswer: vi.fn(), keepOverride: vi.fn() }));
const setOwner = vi.hoisted(() => vi.fn());
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => app.auth }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: app.userId }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: () => app.flag,
  useFeatureFlagsFresh: () => app.isFresh,
}));
vi.mock('../../feature-flag-overrides', () => ({ useFeatureFlagOverrides: () => app.overrides }));
vi.mock('../long-tasks-flag', () => ({ isLongTasksOn: () => app.isOn, longTasksFlag: flagStore }));
vi.mock('../registry', () => ({ longTasks: { setOwner } }));

import { LongTasksRuntime } from '../LongTasksRuntime';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(app, {
    auth: { isAuthenticated: false, isLoading: true },
    userId: undefined,
    flag: undefined,
    isFresh: false,
    overrides: { loaded: true, overrides: {} },
    isOn: true,
  });
});

it('names no owner until it knows who is signed in', () => {
  const { rerender } = render(<LongTasksRuntime />);
  app.auth = { isAuthenticated: true, isLoading: false };
  rerender(<LongTasksRuntime />);
  expect(setOwner).not.toHaveBeenCalled();
  app.userId = 'alex';
  rerender(<LongTasksRuntime />);
  app.auth = { isAuthenticated: false, isLoading: false };
  rerender(<LongTasksRuntime />);
  expect(setOwner.mock.calls).toEqual([['alex'], [null]]);
});

it('leaves the registry alone in a launch with the flag off', () => {
  Object.assign(app, { isOn: false, auth: { isAuthenticated: true, isLoading: false }, userId: 'alex' });
  render(<LongTasksRuntime />);
  expect(setOwner).not.toHaveBeenCalled();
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
