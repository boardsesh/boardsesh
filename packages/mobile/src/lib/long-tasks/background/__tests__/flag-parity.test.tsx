// @vitest-environment jsdom
// One launch has one card policy: the old one of each engine, or the one for every task. Never both.
import { render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ isOn: false, os: 'ios' }));
const old = vi.hoisted(() => ({ posts: vi.fn(() => () => {}), scan: vi.fn(() => () => {}) }));
const policy = vi.hoisted(() => vi.fn((_io: { kinds: readonly { kind: string }[] }) => () => {}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: {
    get OS() {
      return flag.os;
    },
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../../registry', () => ({ longTasks: {} }));
vi.mock('../policy', () => ({ runBackgroundPolicy: policy }));
vi.mock('../../../video-post/background-work', () => ({ keepPostsRunning: old.posts }));
vi.mock('../../../attempts/keep-scan-running', () => ({ keepScanRunning: old.scan }));
vi.mock('../../../video-post/use-posting-now', () => ({ postingRun: {} }));
vi.mock('../../../video-post/video-posts', () => ({ videoPosts: {} }));
vi.mock('../../../../notifications/posted-video-notice', () => ({ showPostedNotice: vi.fn() }));
vi.mock('../../../../notifications/scan-done-notice', () => ({ showScanDoneNotice: vi.fn() }));

import { KeepScanRunning } from '../../../../components/attempts/KeepScanRunning';
import { KeepPostsRunning } from '../../../../components/video-post/KeepPostsRunning';
import { BackgroundPolicy } from '../BackgroundPolicy';

const launch = (isOn: boolean, os = 'ios') => {
  Object.assign(flag, { isOn, os });
  render(
    <>
      <BackgroundPolicy />
      <KeepPostsRunning />
      <KeepScanRunning />
    </>,
  );
  return [old.posts, old.scan, policy].map((run) => run.mock.calls.length);
};
beforeEach(() => {
  vi.clearAllMocks();
});

it('runs only the code of before with the flag off', () => {
  expect(launch(false)).toEqual([1, 1, 0]);
});

it('runs only the policy with the flag on, for both kinds on an iPhone', () => {
  expect(launch(true)).toEqual([0, 0, 1]);
  expect(policy.mock.lastCall?.[0].kinds.map(({ kind }) => kind)).toEqual(['video-post', 'ending-scan']);
});

it('has no check of endings on Android', () => {
  expect(launch(true, 'android')).toEqual([0, 0, 1]);
  expect(policy.mock.lastCall?.[0].kinds.map(({ kind }) => kind)).toEqual(['video-post']);
});
