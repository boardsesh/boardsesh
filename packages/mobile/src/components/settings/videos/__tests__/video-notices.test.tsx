// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoNoticeSettings } from '../../../../lib/video-post/climb-video-notice-requests';

const { app } = vi.hoisted(() => ({
  app: {
    generation: 1,
    isOffline: false,
    server: { likes: true, comments: true, commentPushes: true } as VideoNoticeSettings,
    isDown: false,
    /** What was asked to change, in order. */
    changes: [] as Partial<VideoNoticeSettings>[],
    /** Holds a change back until the test lets it go. */
    gate: null as (() => Promise<void>) | null,
    toasts: [] as string[],
    phone: { status: 'granted', canAskAgain: false },
    /** What the climber answers to the phone's own question. */
    answers: 'granted',
    asked: 0,
    /** Before 13 it says that it can be asked, and asks nobody anything. */
    isOldAndroid: false,
    settingsOpened: 0,
  },
}));
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../../video-post/__tests__/fake-native');
  return { AppState: reactNative.AppState, Platform: { OS: 'ios' } };
});
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ ...app.phone }) }));
vi.mock('../../../../notifications/device-registration', () => ({
  registerNotificationDevice: async (asks: boolean) => {
    app.asked += asks ? 1 : 0;
    app.phone = { status: app.answers, canAskAgain: app.phone.canAskAgain && app.isOldAndroid };
    return app.answers === 'granted';
  },
}));
vi.mock('../../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.generation }));
vi.mock('../../../../lib/auth-store', () => ({
  getAuthToken: async () => 'token',
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.generation,
}));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../lib/open-app-settings', () => ({
  openAppSettings: async () => {
    app.settingsOpened += 1;
    return true;
  },
}));
vi.mock('../../../../lib/video-post/climb-video-notice-requests', () => ({
  videoNoticeSettings: async () => {
    if (app.isDown) {
      throw new Error('no answer');
    }
    return { ...app.server };
  },
  changeVideoNoticeSettings: async (change: Partial<VideoNoticeSettings>) => {
    app.changes.push(change);
    if (!app.isDown) {
      app.server = { ...app.server, ...change };
    }
    const answer = { ...app.server };
    await app.gate?.();
    if (app.isDown) {
      throw new Error('no answer');
    }
    return answer;
  },
}));
vi.mock('../../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: (message: string) => app.toasts.push(message) }),
}));

import { reactI18next } from '../../../video-post/__tests__/english';
import { appGoes, resetNative } from '../../../video-post/__tests__/fake-native';
import type { SettingsTranslate } from '../../root/settings-pages';
import { buildNoticesSection, type NoticeSwitch } from '../notices-section';
import { useVideoNotices } from '../use-video-notices';

const { t: english } = reactI18next.useTranslation('common');
const t: SettingsTranslate = (key) => english(key);
let client: QueryClient;
let page: { current: ReturnType<typeof useVideoNotices> };
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const rows = () => (page.current ? buildNoticesSection(t, page.current).rows : []);
function toggle(which: NoticeSwitch) {
  const found = rows().find(({ key }) => key === `videoNotices.${which}`);
  if (found?.kind !== 'toggle') {
    throw new Error(`no switch for ${which}`);
  }
  return found;
}
const flip = (which: NoticeSwitch, isOn: boolean) => act(async () => toggle(which).onValueChange(isOn));
const phoneButton = () => {
  const found = rows().find(({ kind }) => kind === 'button');
  return found?.kind === 'button' ? found : null;
};
async function open() {
  const { result, rerender } = renderHook(() => useVideoNotices(true), { wrapper });
  page = result;
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  return rerender;
}

beforeEach(() => {
  resetNative();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(app, {
    generation: 1,
    isOffline: false,
    isDown: false,
    changes: [],
    gate: null,
    toasts: [],
    phone: {
      status: 'granted',
      canAskAgain: false,
    },
    answers: 'granted',
    asked: 0,
    isOldAndroid: false,
    settingsOpened: 0,
    server: {
      likes: true,
      comments: true,
      commentPushes: true,
    },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('the switches for notices about videos', () => {
  it('are what the account has, and nothing more while the phone lets pushes through', async () => {
    app.server = { likes: true, comments: true, commentPushes: false };
    await open();
    expect(rows()).toMatchObject([
      { label: 'Likes on my videos', value: true, disabled: false },
      { label: 'Comments on my videos and replies to me', value: true, disabled: false },
      { label: 'Push for comments and replies', value: false, disabled: false, subtitle: undefined },
    ]);
  });

  it('are not there while the server says nothing about them', async () => {
    app.isDown = true;
    await open();
    expect(page.current).toBeNull();
  });

  it('are not asked for when they can do nothing with videos', async () => {
    const { result } = renderHook(() => useVideoNotices(false), { wrapper });
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(result.current).toBeNull();
  });

  it.each<NoticeSwitch>(['likes', 'comments', 'commentPushes'])('%s goes off and on again, alone', async (which) => {
    await open();
    await flip(which, false);
    expect(toggle(which)).toMatchObject({ value: false });
    await flip(which, true);
    expect(toggle(which)).toMatchObject({ value: true, disabled: false });
    expect(app.changes).toEqual([{ [which]: false }, { [which]: true }]);
    expect(app.toasts).toEqual([]);
  });

  it('move with the tap, and go back when it was not saved', async () => {
    await open();
    let letGo = () => {};
    app.gate = () => new Promise((resolve) => (letGo = resolve));
    app.isDown = true;
    await flip('likes', false);
    expect(toggle('likes')).toMatchObject({ value: false, disabled: true });
    expect(app.toasts).toEqual([]);
    await act(async () => letGo());
    await waitFor(() => expect(toggle('likes')).toMatchObject({ value: true, disabled: false }));
    expect(app.toasts).toEqual(['That didn’t save. Try again.']);
  });

  it('keep the last tap on each when the answers come in the wrong order', async () => {
    await open();
    const waiting: (() => void)[] = [];
    app.gate = () => new Promise((resolve) => void waiting.push(resolve));
    await flip('likes', false);
    await flip('comments', false);
    await act(async () => waiting[1]());
    // This one was answered before the server had heard about the comments.
    await act(async () => waiting[0]());
    expect([toggle('likes').value, toggle('comments').value]).toEqual([false, false]);
  });

  it('has no push without comments, and remembers that they wanted it', async () => {
    await open();
    await flip('comments', false);
    expect(toggle('commentPushes')).toMatchObject({
      value: false,
      disabled: true,
      disabledReason: 'Turn on comments and replies first.',
      subtitle: 'Turn on comments and replies first.',
    });
    await flip('comments', true);
    expect(toggle('commentPushes')).toMatchObject({ value: true, disabled: false });
    expect(app.server.commentPushes).toBe(true);
  });

  it('show the last answer without a signal, and say why they can not change', async () => {
    const rerender = await open();
    app.isOffline = true;
    rerender();
    for (const which of ['likes', 'comments', 'commentPushes'] as const) {
      expect(toggle(which)).toMatchObject({ value: true, disabled: true, subtitle: 'Connect to change this.' });
    }
  });

  it('never show or change one account’s for the next', async () => {
    const rerender = await open();
    let letGo = () => {};
    app.gate = () => new Promise((resolve) => (letGo = resolve));
    await flip('likes', false);
    app.generation = 2;
    app.server = { likes: true, comments: true, commentPushes: true };
    rerender();
    expect(page.current).toBeNull();
    await waitFor(() => expect(page.current).not.toBeNull());
    app.isDown = true;
    await act(async () => letGo());
    expect(toggle('likes').value).toBe(true);
    expect(app.toasts).toEqual([]);
  });
});

describe('when pushes are off for this phone', () => {
  it('says so at the push, and goes to the phone’s settings', async () => {
    app.phone = { status: 'denied', canAskAgain: false };
    await open();
    expect(toggle('commentPushes')).toMatchObject({
      value: true,
      subtitle: 'Notifications are off for Boardsesh on this phone.',
    });
    expect(phoneButton()?.label).toBe('Open Settings');
    act(() => phoneButton()?.onPress());
    expect([app.settingsOpened, app.asked]).toEqual([1, 0]);
    // They allow it there, and come back.
    app.phone = { status: 'granted', canAskAgain: false };
    appGoes('active');
    await waitFor(() => expect(phoneButton()).toBeNull());
    expect(toggle('commentPushes').subtitle).toBeUndefined();
  });

  it('says nothing about the phone while comments are off anyway', async () => {
    app.phone = { status: 'denied', canAskAgain: false };
    app.server = { likes: true, comments: false, commentPushes: true };
    await open();
    expect(phoneButton()).toBeNull();
  });

  it.each([false, true])('asks once, and then points to its settings (an old Android: %s)', async (isOldAndroid) => {
    Object.assign(app, { phone: { status: 'undetermined', canAskAgain: true }, answers: 'denied', isOldAndroid });
    await open();
    expect(phoneButton()?.label).toBe('Allow notifications');
    await act(async () => phoneButton()?.onPress());
    expect([app.asked, phoneButton()?.label]).toEqual([1, 'Open Settings']);
  });

  it('asks when they switch the push on, and saves that whatever they answer', async () => {
    Object.assign(app, { phone: { status: 'undetermined', canAskAgain: true }, answers: 'denied' });
    app.server.commentPushes = false;
    await open();
    await flip('likes', false);
    expect(app.asked).toBe(0);
    await flip('commentPushes', true);
    expect([app.asked, app.server.commentPushes, toggle('commentPushes').value]).toEqual([1, true, true]);
    expect(phoneButton()?.label).toBe('Open Settings');
  });
});
