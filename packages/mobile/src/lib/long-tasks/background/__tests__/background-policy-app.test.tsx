// @vitest-environment jsdom
// The policy as the app mounts it. Everything here is the app's own code, down to the native module.
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostingNow } from '../../../video-post/posting-now';
import type { fakeNativeWork } from '../../../background-work/__tests__/fake-native-work';

const phone = vi.hoisted(() => ({
  os: 'ios',
  currentState: 'active',
  listeners: new Set<(state: string) => void>(),
  work: null as unknown,
}));
const posting = vi.hoisted(() => ({ now: null as unknown, listeners: new Set<() => void>() }));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.currentState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
  },
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../../modules/background-work/src/index', async () => {
  const { fakeNativeWork: create } = await import('../../../background-work/__tests__/fake-native-work');
  const work = create();
  phone.work = work;
  return { ...work.native, keepsCutGoing: () => false };
});
vi.mock('../../../video-post/use-posting-now', () => ({
  postingRun: {
    now: () => posting.now,
    subscribe: (listener: () => void) => {
      posting.listeners.add(listener);
      return () => posting.listeners.delete(listener);
    },
    onDone: () => () => {},
  },
}));
vi.mock('../../../video-post/video-posts', () => ({ videoPosts: { getState: () => ({ posts: [] }) }, postViews: {} }));
vi.mock('../../../video-post/card-run', () => ({
  cardRun: {
    now: () => posting.now,
    subscribe: (listener: () => void) => {
      posting.listeners.add(listener);
      return () => posting.listeners.delete(listener);
    },
    uploads: () => [],
    views: () => [],
  },
}));
vi.mock('../../../video-post/use-video-posts', () => ({ videoPostActions: {} }));
vi.mock('../../../video-post/posts-at-work', () => ({ postsOwner: () => 'alex' }));
vi.mock('../../../../notifications/posted-video-notice', () => ({ showPostedNotice: vi.fn() }));
vi.mock('../../../../notifications/download-done-notice', () => ({ showDownloadDoneNotice: vi.fn() }));
vi.mock('../../../../notifications/scan-done-notice', () => ({ showScanDoneNotice: vi.fn() }));

import { scanRun } from '../../../attempts/scan-run';
import { sharedWork } from '../../../background-work/shared-work';
import { climberAsked } from '../../../video-post/climber-asked';
import { run } from '../../../video-post/__tests__/fake-card-phone';
import { task } from '../../__tests__/task-fixture';
import { postingPhone } from '../../adapters/video-post';
import { longTasks } from '../../registry';
import { BackgroundPolicy } from '../BackgroundPolicy';
import { halts } from '../halts';

const system = phone.work as ReturnType<typeof fakeNativeWork>;
const describeWith = vi.spyOn(sharedWork, 'describeWith');
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const go = async (state: string) => {
  phone.currentState = state;
  phone.listeners.forEach((listener) => listener(state));
  await settle();
};

/** The app opens, and they tap Post. */
async function post(os = 'ios') {
  phone.os = os;
  render(<BackgroundPolicy />);
  posting.now = run({ percent: 40 }) satisfies PostingNow;
  longTasks.upsert(task('a', { title: { namespace: 'video', key: 'postingNow.title' }, canPause: os === 'android' }), {
    pause: () => {},
  });
  posting.listeners.forEach((listener) => listener());
  climberAsked();
  await settle();
}
const asked = () => system.native.begin.mock.calls.map(([{ title }]) => title);

beforeEach(() => {
  longTasks.setOwner('alex');
  phone.currentState = 'active';
});
afterEach(async () => {
  cleanup();
  posting.now = null;
  longTasks.remove('a');
  await settle();
  vi.clearAllMocks();
});

describe('the background policy in the app', () => {
  it('has one card that says what the registry does, and no other', async () => {
    await post();
    expect(asked()).toEqual(['postingNow.title']);
    expect(describeWith).toHaveBeenCalledOnce();
    cleanup();
    expect(describeWith).toHaveBeenLastCalledWith(null);
  });

  it('halts the row for the reason that Android gives', async () => {
    await post('android');
    expect(system.native.begin.mock.lastCall?.[0].action?.label).toBe('mobile.longTasks.actions.pause.posting');
    expect(postingPhone()).toMatchObject({ halt: null, canPause: true });
    await go('background');
    system.expiring('network');
    system.expired('network');
    await settle();
    expect(postingPhone().halt).toBe('network');
    await go('active');
    expect(postingPhone().halt).toBeNull();
  });

  it('has a check of endings on an iPhone only', async () => {
    await post('android');
    const check = scanRun.begin({ checked: 1, total: 4 });
    longTasks.upsert(task('s', { kind: 'ending-scan' }));
    await settle();
    expect(system.native.update.mock.lastCall?.[0].title).toBe('postingNow.title');
    scanRun.end(check, { finished: false, checked: 1, likely: 0 });
    longTasks.remove('s');
  });
});
