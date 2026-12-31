// @vitest-environment jsdom
//
// From + to the Post page with a video on it: the real route, with a fake phone and a fake picker.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoDraft } from '../open-post-video';

type Asset = { uri: string; width: number; height: number; duration: number | null; fileSize: number };
type Ended = (event: { data?: { closing?: boolean } }) => void;
const { phone } = vi.hoisted(() => ({
  phone: {
    ids: 0,
    pushed: [] as { params: Record<string, string> }[],
    /** The route's own animation, each time it was changed. */
    animations: [] as unknown[],
    isFocused: true,
    ended: new Set<Ended & (() => void)>(),
    closed: 0,
    /** Listens to another screen opening on top. */
    covered: new Set<Ended & (() => void)>(),
    sizes: {} as Record<string, number>,
    generation: 1,
    questions: [] as { title: string; message?: string; buttons: string[] }[],
    answers: [] as (boolean | Promise<boolean>)[],
    discarded: [] as string[],
    canCut: false,
    /** What the Post page got. */
    draft: null as VideoDraft | null,
  },
}));
vi.mock('react-native', async () => {
  const { reactNative } = await import('./fake-native');
  const Platform = {
    get OS() {
      return reactNative.Platform.OS;
    },
    select: (choices: Record<string, unknown>) => choices[reactNative.Platform.OS] ?? choices.default,
  };
  return { ...reactNative, Platform };
});
vi.mock('react-native-edge-to-edge', () => ({ SystemBars: () => <i data-testid="light-bars" /> }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-image-picker', async () => (await import('./fake-picker')).imagePicker);
vi.mock('expo-crypto', () => ({ randomUUID: () => `draft-${(phone.ids += 1)}` }));
vi.mock('expo-router', async () => {
  const { useState } = await import('react');
  const navigation = {
    addListener: (event: string, listener: Ended & (() => void)) => {
      const listeners = event === 'blur' ? phone.covered : phone.ended;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isFocused: () => phone.isFocused,
    setOptions: ({ animation }: { animation?: string }) => phone.animations.push(animation),
  };
  const router = {
    push: (to: (typeof phone.pushed)[number]) => phone.pushed.push(to),
    canGoBack: () => true,
    back: () => (phone.closed += 1),
  };
  return {
    router,
    useRouter: () => router,
    useNavigation: () => navigation,
    useIsFocused: () => phone.isFocused,
    // Its own for as long as the screen is there, whatever opens after it.
    useLocalSearchParams: () => useState(() => phone.pushed.at(-1)?.params ?? {})[0],
  };
});
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => phone.canCut,
  isVideoEditAvailable: () => false,
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: { enabled: true, isPrivate: false } }),
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => phone.discarded.push(uri),
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => phone.sizes[uri] ?? null },
}));
vi.mock('../../../providers/dialog-provider', () => {
  type Question = { title: string; message?: string; confirmLabel: string; cancelLabel: string };
  const confirm = async ({ title, message, confirmLabel, cancelLabel }: Question) => {
    phone.questions.push({ title, message, buttons: [cancelLabel, confirmLabel] });
    return phone.answers.shift() ?? false;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {} }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../create-climb/create-climb-presentation', () => ({
  createClimbRouteAnimation: () => ({ animation: 'slide_from_bottom' }),
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'fullScreen' }));
vi.mock('../../launch-update/hold-until-launch-ready', () => ({ holdUntilLaunchReady: (route: unknown) => route }));
vi.mock('../use-is-hidden', () => ({ useIsHidden: () => false }));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../use-post-draft', () => ({
  usePostDraft: (_id: string, draft: VideoDraft) => {
    phone.draft = draft;
    return { isPosted: false, post: () => {} };
  },
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => null }));
vi.mock('../../../lib/climb-videos/own-still', () => ({ readStill: () => new Promise(() => {}) }));
vi.mock('../../video-player/use-mark-attempt', () => ({ markAs: async () => {} }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../PostStep', () => ({
  PostStep: () => <pre data-testid="post">{JSON.stringify(phone.draft)}</pre>,
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import PostVideoRoute from '../../../../app/post-video';
import { openPostVideo, pickVideoToPost, videoDraft } from '../open-post-video';
import type { VideoPostTarget } from '../video-post-target';
import { appGoes, native, resetNative } from './fake-native';
import { picker, resetPicker, startCopy } from './fake-picker';

const MB = 1024 * 1024;
const target = {
  climb: { uuid: 'abc', name: 'Floats Your Boat', boardName: 'kilter', angle: 40, isMirror: false },
  difficulty: '7a/V6',
  isHidden: false,
  sticker: null,
} as VideoPostTarget;
const asset = (uri: string, changes: Partial<Asset> = {}) => ({
  uri,
  width: 1080,
  height: 1920,
  duration: 19_000,
  // The one in the photo library: not the size of the copy that was handed over.
  fileSize: 44 * MB,
  ...changes,
});
const passes = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const screenIsUp = () => act(async () => phone.ended.forEach((listener) => listener({ data: { closing: false } })));
/** Taps +, and stops with the phone's picker open. */
async function openPicker() {
  pickVideoToPost(target);
  const route = render(<PostVideoRoute />);
  await screenIsUp();
  return route;
}
const answer = (...assets: Asset[]) => act(async () => picker.opened.at(-1)?.answer(assets));
const isDrawn = () => screen.queryByTestId('light-bars') !== null;
const getting = () => screen.queryByTestId('getting-video')?.textContent ?? null;
const posted = (): VideoDraft | null => {
  const page = screen.queryByTestId('post');
  return page && JSON.parse(page.textContent);
};
const GETTING = 'Getting your video from PhotosA long video can take a minute. One in iCloud downloads first.';

let startsAt = 0;
beforeEach(() => {
  vi.useFakeTimers();
  // The clock starts at nothing each time. Later in every test, so its first tap is not the second of the one before.
  startsAt += 1_000_000;
  vi.advanceTimersByTime(startsAt);
  resetNative();
  resetPicker();
  phone.ended.clear();
  phone.covered.clear();
  Object.assign(phone, {
    pushed: [],
    animations: [],
    isFocused: true,
    closed: 0,
    sizes: {
      'good.mov': 20 * MB,
      'second.mov': 30 * MB,
      'huge.mov': 251 * MB,
      'limit.mov': 250 * MB,
      '3k.mov': 513 * MB,
    },
    generation: 1,
    questions: [],
    answers: [],
    discarded: [],
    canCut: false,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('picking a video to post', () => {
  it('has the page under the picker before the video is there, and goes on into it', async () => {
    await openPicker();
    expect([picker.opened.length, isDrawn(), getting()]).toEqual([1, false, null]);
    await passes(1_000);
    expect([isDrawn(), getting()]).toEqual([true, GETTING]);
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe('Floats Your Boat');
    expect(screen.getByTestId('sheet-top-bar-trailing').hasAttribute('disabled')).toBe(true);
    await passes(60_000);
    expect(getting()).toBe(GETTING);
    await answer(asset('good.mov'));
    // With the size of the file itself.
    expect(posted()).toMatchObject({
      target: { climb: { uuid: 'abc' } },
      video: { uri: 'good.mov', seconds: 19, width: 1080, height: 1920 },
      bytes: 20 * MB,
    });
    expect([getting(), isDrawn(), phone.pushed.length, phone.closed]).toEqual([null, true, 1, 0]);
    // The page owns the file now.
    expect([phone.discarded, phone.questions]).toEqual([[], []]);
    expect(phone.animations).toEqual(['none', 'slide_from_bottom']);
  });

  it('shows a video that is there at once', async () => {
    await openPicker();
    await answer(asset('good.mov'));
    expect([posted()?.video.uri, isDrawn()]).toEqual(['good.mov', true]);
  });

  it('opens the picker also when nobody says that the screen is up', async () => {
    pickVideoToPost(target);
    render(<PostVideoRoute />);
    await passes(799);
    expect(picker.opened).toHaveLength(0);
    await passes(1);
    expect(picker.opened).toHaveLength(1);
  });

  it('opens one screen for two fast taps, and another for a tap after that', async () => {
    pickVideoToPost(target);
    pickVideoToPost(target);
    expect(phone.pushed).toHaveLength(1);
    await passes(1_000);
    pickVideoToPost(target);
    expect(phone.pushed.map(({ params }) => params.picks)).toEqual(['yes', 'yes']);
  });

  it.each([
    ['at once', 0],
    ['after a long look', 30_000],
  ])('leaves nothing behind for whoever goes back in the picker %s', async (_when, lookedMs) => {
    const { unmount } = await openPicker();
    await passes(lookedMs);
    await answer();
    // Gone while the picker still slides away, and closed after that.
    expect([isDrawn(), getting(), phone.closed]).toEqual([false, null, 0]);
    expect(phone.animations.at(-1)).toBe('none');
    await passes(5_000);
    expect([phone.closed, isDrawn()]).toEqual([1, false]);
    unmount();
    expect(videoDraft(phone.pushed[0].params.id)).toBeNull();
  });
});

describe('leaving while the phone still copies the video', () => {
  it('has a Cancel, and deletes the video when it comes', async () => {
    const { unmount } = await openPicker();
    await passes(20_000);
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    expect(phone.closed).toBe(1);
    // It was there to see, so it slides away.
    expect(phone.animations.at(-1)).toBe('slide_from_bottom');
    unmount();
    await answer(asset('good.mov'));
    await passes(5_000);
    expect([phone.discarded, phone.questions, picker.opened.length, phone.closed]).toEqual([['good.mov'], [], 1, 1]);
  });

  it('never opens a picker after it', async () => {
    pickVideoToPost(target);
    const { unmount } = render(<PostVideoRoute />);
    unmount();
    await passes(5_000);
    expect(picker.opened).toHaveLength(0);
  });

  it('never shows the next account what the one before picked', async () => {
    await openPicker();
    await passes(1_000);
    phone.generation = 2;
    await answer(asset('good.mov'));
    await passes(5_000);
    expect([posted(), phone.discarded, phone.questions, phone.closed]).toEqual([null, ['good.mov'], [], 1]);
  });

  it('is over when another screen opens, which closes an iPhone’s picker without a word', async () => {
    const { rerender } = await openPicker();
    await passes(1_000);
    phone.isFocused = false;
    await act(async () => phone.covered.forEach((listener) => listener()));
    rerender(<PostVideoRoute />);
    await passes(5_000);
    // Under the other screen, because closing would close that one.
    expect([getting(), phone.closed]).toEqual([null, 0]);
    await answer(asset('good.mov'));
    expect([posted(), phone.discarded]).toEqual([null, ['good.mov']]);
    // A video from another app gets a Post screen of its own, which says nothing about this one.
    const shared = { uri: 'shared.mov', seconds: 19, width: 1080, height: 1920, bytes: MB };
    act(() => openPostVideo({ target, video: shared, bytes: MB, filmedMs: null }));
    expect([isDrawn(), phone.animations.at(-1)]).toEqual([false, 'none']);
    phone.isFocused = true;
    rerender(<PostVideoRoute />);
    expect([phone.closed, isDrawn()]).toEqual([1, false]);
  });
});

describe('on Android', () => {
  beforeEach(() => {
    native.os = 'android';
  });

  it('shows the page once the picker is gone, in words that fit any photo app', async () => {
    await openPicker();
    appGoes('background');
    await passes(30_000);
    // The picker can be half as high as the screen.
    expect(isDrawn()).toBe(false);
    appGoes('active');
    await passes(300);
    expect([isDrawn(), getting()]).toEqual([true, 'Getting your videoA long video can take a minute.']);
  });

  it('shows nothing of it to whoever went back', async () => {
    await openPicker();
    appGoes('background');
    await passes(2_000);
    appGoes('active');
    await passes(100);
    await answer();
    await passes(5_000);
    expect([isDrawn(), phone.closed, picker.opened.length]).toEqual([false, 1, 1]);
  });

  it('shows the page when the app never went away, so there is a way out', async () => {
    await openPicker();
    await passes(3_000);
    expect(getting()).toContain('Getting your video');
  });

  it('goes on under another screen, because its picker is not on top of this one', async () => {
    await openPicker();
    await act(async () => phone.covered.forEach((listener) => listener()));
    await answer(asset('good.mov'));
    expect(posted()?.video.uri).toBe('good.mov');
  });

  it('says that it waits for the video before this one, and opens the picker once the app is in front', async () => {
    const copied = startCopy();
    await openPicker();
    await passes(999);
    expect([isDrawn(), picker.opened.length]).toEqual([false, 0]);
    await passes(1);
    expect(getting()).toBe('Still copying your last videoYour photos open as soon as that’s done.');
    appGoes('background');
    await act(async () => copied());
    await passes(5_000);
    expect(picker.opened).toHaveLength(0);
    appGoes('active');
    await passes(0);
    expect(picker.opened).toHaveLength(1);
    appGoes('background');
    appGoes('active');
    await passes(300);
    expect(getting()).toContain('Getting your video');
    await answer(asset('good.mov'));
    expect(posted()?.video.uri).toBe('good.mov');
  });

  it('opens no picker for whoever left during that wait, or went to another screen', async () => {
    const copied = startCopy();
    const { unmount } = await openPicker();
    unmount();
    await passes(1_000);
    await openPicker();
    phone.isFocused = false;
    await act(async () => copied());
    await passes(5_000);
    expect(picker.opened).toHaveLength(0);
  });

  it('opens the picker after a pick that was lost because Android restarted the screen behind it', async () => {
    // Nobody ever answers that one, and the phone still thinks its picker is open.
    picker.isOpen = true;
    await openPicker();
    await passes(0);
    expect(picker.opened).toHaveLength(1);
    await answer(asset('good.mov'));
    expect([posted()?.video.uri, phone.closed]).toEqual(['good.mov', 0]);
  });
});

describe('a video that can not be posted', () => {
  it('is no good over 250 MB on a build that can not cut, and the picker opens again', async () => {
    phone.answers = [true];
    await openPicker();
    await answer(asset('huge.mov'));
    expect(phone.questions).toMatchObject([{ title: 'That video is over 250 MB' }]);
    expect([phone.discarded, picker.opened.length, isDrawn()]).toEqual([['huge.mov'], 2, true]);
    await answer(asset('limit.mov'));
    expect(posted()?.video.uri).toBe('limit.mov');
  });

  it('is never too large on a build that can make a smaller copy', async () => {
    phone.canCut = true;
    await openPicker();
    await answer(asset('3k.mov'));
    expect([phone.questions, posted()?.bytes]).toEqual([[], 513 * MB]);
  });

  it('is said on the page that it was for, which closes when they leave it at that', async () => {
    let choose = (_again: boolean) => {};
    phone.answers = [new Promise((resolve) => (choose = resolve))];
    await openPicker();
    await answer(asset('second.mov', { width: 3840, height: 2160 }));
    expect([isDrawn(), phone.closed]).toEqual([true, 0]);
    await act(async () => choose(false));
    expect([phone.closed, picker.opened.length]).toEqual([1, 1]);
    expect(phone.animations.at(-1)).toBe('slide_from_bottom');
  });

  it('leaves nothing behind for whoever goes back in the second picker', async () => {
    phone.answers = [true];
    await openPicker();
    await answer(asset('gone.mov'));
    await answer();
    await passes(5_000);
    expect([isDrawn(), phone.closed]).toEqual([false, 1]);
  });

  const SIDEWAYS = 'This one was filmed sideways. Hold your phone upright next time, or pick another.';
  const NOT_9_16 = 'This one isn’t 9:16. Crop it to 9:16 in your photos, or pick another.';
  it.each([
    ['landscape', 3840, 2160, SIDEWAYS],
    ['square', 1080, 1080, NOT_9_16],
    ['3:4', 1080, 1440, NOT_9_16],
    ['taller than 9:16', 886, 1920, NOT_9_16],
    ['just too wide', 1102, 1920, NOT_9_16],
  ])('says why it takes no %s video', async (_shape, width, height, message) => {
    await openPicker();
    await answer(asset('second.mov', { width, height }));
    expect(phone.questions).toEqual([
      { title: 'Videos need to be full-screen portrait', message, buttons: ['Cancel', 'Pick another'] },
    ]);
    expect([phone.discarded, posted()]).toEqual([['second.mov'], null]);
  });

  it.each([
    [1728, 3072],
    [2160, 3840],
    [1101, 1920],
    [1059, 1920],
  ])('takes a video of %i x %i', async (width, height) => {
    await openPicker();
    await answer(asset('good.mov', { width, height }));
    expect([phone.questions, phone.discarded]).toEqual([[], []]);
    expect(posted()?.video).toMatchObject({ width, height });
  });

  it('talks about the shape and not the size of a video that has both wrong', async () => {
    await openPicker();
    await answer(asset('huge.mov', { width: 3840, height: 2160 }));
    expect(phone.questions).toMatchObject([{ message: SIDEWAYS }]);
  });

  it.each([
    ['a file that is gone', asset('gone.mov')],
    ['a file without a length', asset('good.mov', { duration: null })],
    // Never told that it was filmed wrong, because nobody knows.
    ['a file without a size in pixels', asset('good.mov', { width: 0, height: 0 })],
  ])('can not use %s', async (_what, picked) => {
    await openPicker();
    await answer(picked);
    expect(phone.questions).toMatchObject([{ title: 'We can’t read that video' }]);
    expect([phone.discarded, posted()]).toEqual([[picked.uri], null]);
  });

  it('says so when the picker breaks', async () => {
    phone.answers = [true];
    await openPicker();
    await act(async () => picker.opened[0].fail(new Error('iCloud')));
    expect(phone.questions).toMatchObject([{ title: 'That video didn’t open', buttons: ['Cancel', 'Try again'] }]);
    await answer(asset('good.mov'));
    expect(posted()?.video.uri).toBe('good.mov');
  });
});
