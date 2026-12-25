// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { app } = vi.hoisted(() => ({
  app: {
    segments: ['(tabs)', 'climbs'] as string[],
    isAuthenticated: true,
    isConsentSettled: true,
    isLaunched: true,
    started: 0,
    went: [] as unknown[],
    router: {
      push: (to: unknown) => void app.went.push(['push', to]),
      setParams: (params: unknown) => void app.went.push(['setParams', params]),
    },
  },
}));
vi.mock('expo-router', () => ({ useRouter: () => app.router, useSegments: () => app.segments }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: app.isAuthenticated }) }));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => app.isConsentSettled }));
vi.mock('../../../lib/launch-hold', () => ({ useLaunchHoldReleased: () => app.isLaunched }));
vi.mock('../../../lib/share-video/receive-video', async () => {
  const { changeSharedVideo } = await import('../../../lib/share-video/shared-video-store');
  return {
    startSharedVideos: () => {
      app.started += 1;
    },
    openSharedVideo: (id: string) => changeSharedVideo(id, { isOpened: true }),
  };
});

import { allSharedVideos, forgetSharedVideo, putSharedVideo } from '../../../lib/share-video/shared-video-store';
import { useOpenSharedVideo } from '../use-open-shared-video';

const arrives = (id: string) =>
  putSharedVideo({ id, arrivedMs: 1, stage: { kind: 'copying' }, isUnclaimed: false, isOpened: false });
const opened = (id: string) => ['push', { pathname: '/share-video', params: { id } }];

beforeEach(() => {
  Object.assign(app, {
    segments: ['(tabs)', 'climbs'],
    isAuthenticated: true,
    isConsentSettled: true,
    isLaunched: true,
    started: 0,
    went: [],
  });
});
afterEach(() => {
  cleanup();
  allSharedVideos().forEach(({ id }) => forgetSharedVideo(id));
});

describe('useOpenSharedVideo', () => {
  it('opens "Which climb?" for a video that arrives while the app runs, before its copy is done', () => {
    renderHook(() => useOpenSharedVideo());
    expect([app.went, app.started]).toEqual([[], 1]);
    act(() => arrives('one'));
    expect(app.went).toEqual([opened('one')]);
  });

  it('opens the same video twice when it is shared twice, each on its own', () => {
    renderHook(() => useOpenSharedVideo());
    act(() => arrives('one'));
    act(() => arrives('two'));
    expect(app.went).toEqual([opened('one'), opened('two')]);
  });

  it.each([
    ['nobody is signed in', { isAuthenticated: false }],
    ['the privacy question is open', { isConsentSettled: false }],
    ['an update can still start the app over', { isLaunched: false }],
    ['the sign-in screen is closing', { segments: ['auth', 'login'] }],
    ['the privacy question is closing', { segments: ['privacy-consent'] }],
    ['the app is on its way to its first tab', { segments: [] }],
  ])('waits while %s, and opens it once after that', (_why, changes) => {
    const usual = { ...app };
    arrives('one');
    Object.assign(app, changes);
    const { rerender } = renderHook(() => useOpenSharedVideo());
    rerender();
    expect(app.went).toEqual([]);
    Object.assign(app, usual, { went: app.went });
    rerender();
    rerender();
    expect(app.went).toEqual([opened('one')]);
  });

  it.each([
    ['the Post screen', ['post-video']],
    ['the climb that is playing', ['play']],
    ['a link that is being added', ['share-beta']],
  ])('goes on top of %s, which is still there afterwards', (_what, segments) => {
    app.segments = segments;
    renderHook(() => useOpenSharedVideo());
    act(() => arrives('one'));
    expect(app.went).toEqual([opened('one')]);
  });

  it('takes the place of the one they were choosing a climb for', () => {
    app.segments = ['share-video'];
    renderHook(() => useOpenSharedVideo());
    act(() => arrives('two'));
    expect(app.went).toEqual([['setParams', { id: 'two' }]]);
  });
});
