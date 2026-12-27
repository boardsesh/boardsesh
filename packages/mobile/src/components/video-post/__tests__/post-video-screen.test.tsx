// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoToWatch } from '../../video-player/open-video';

const { phone } = vi.hoisted(() => ({
  phone: {
    account: { enabled: true, isPrivate: false } as { enabled: boolean; isPrivate: boolean } | undefined,
    posted: [] as unknown[],
    /** What the queue does with a new video, when it does not just take it. */
    copy: null as (() => Promise<string>) | null,
    /** The post left the queue in the same moment. */
    isGone: false,
    pushed: [] as { params: { id: string } }[],
    /** The page of the video, which takes the place of Post. */
    receipt: null as { toWatch: VideoToWatch; replaces?: boolean } | null,
    released: [] as unknown[],
    questions: [] as string[],
    discards: false,
    focused: true,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-video', async () => {
  const { expoVideo } = await import('../../video-compare/__tests__/fake-video');
  return { ...expoVideo, VideoView: () => <div data-testid="frames" /> };
});
vi.mock('expo-image', () => ({ Image: () => <img alt="" data-testid="frames" /> }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'draft' }));
vi.mock('expo-router', () => ({
  router: { push: (to: { params: { id: string } }) => phone.pushed.push(to) },
  useIsFocused: () => phone.focused,
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
// Cropping has tests of its own. This phone's build is from before it could.
vi.mock('../../video-compare/pick-videos', () => ({}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: Error,
  isVideoCutAvailable: () => false,
  isVideoEditAvailable: () => false,
  isVideoOpeningAvailable: () => false,
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V3', gradeFormat: 'v' }),
}));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: phone.account }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (...clip: unknown[]) => phone.released.push(clip),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    post: (input: unknown) => {
      phone.posted.push(input);
      return phone.copy ? phone.copy() : Promise.resolve('one');
    },
  },
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async ({ title }: { title: string }) => {
    phone.questions.push(title);
    return phone.discards;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
}));
vi.mock('../../../lib/video-post/video-posts', () => ({
  postViews: { byId: (id: string) => (phone.isGone ? null : { id }) },
}));
vi.mock('../../../lib/climb-videos/shown-video', () => ({ shownPost: (post: object) => post }));
vi.mock('../../video-player/open-video', () => ({
  openVideo: (toWatch: VideoToWatch, { replaces }: { replaces?: boolean } = {}) => {
    phone.receipt = { toWatch, replaces };
  },
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../ArchiveDraft', () => ({
  default: ({ source, children }: { source: unknown; children: (source: unknown) => ReactNode }) => children(source),
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: ({ isHidden }: { isHidden: boolean | null }) => isHidden }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../CardActionRow', async () => (await import('./fake-native')).controls.CardActionRow);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { defaultEdit, type VideoEdit } from '@boardsesh/video-edit';
import { PostNotQueued } from '../../../lib/video-post/post-engine-io';
import { becomes, newest, players } from '../../video-compare/__tests__/fake-video';
import { openPostVideo, type VideoDraft } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';
import { native, pins, pressBack, resetNative } from './fake-native';

const draft = (changes: Partial<VideoDraft['target']> = {}): VideoDraft => ({
  target: {
    climb: { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false },
    difficulty: '6a/V3',
    isHidden: false,
    sticker: null,
    caption: 'Floats Your Boat V3 @ 40°',
    ...changes,
  },
  video: { uri: 'try.mov', seconds: 19, width: 1080, height: 1920, bytes: 140_000_000 },
  bytes: 140_000_000,
  filmedMs: null,
});
const onClose = vi.fn();
const openScreen = () => render(<PostVideoScreen id={phone.pushed.at(-1)?.params.id} onClose={onClose} />);
function open(changes?: Partial<VideoDraft['target']>) {
  openPostVideo(draft(changes));
  return openScreen();
}
const settled = () => act(async () => {});
const tap = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const bar = (part: 'leading' | 'trailing' | 'title') =>
  screen.queryByTestId(`sheet-top-bar-${part}`)?.textContent ?? null;
beforeEach(() => {
  resetNative();
  players.length = 0;
  onClose.mockClear();
  pins.count = 0;
  Object.assign(phone, {
    account: { enabled: true, isPrivate: false },
    posted: [],
    copy: null,
    isGone: false,
    pushed: [],
    receipt: null,
    released: [],
    questions: [],
    discards: false,
    focused: true,
  });
});
afterEach(cleanup);

describe('Post', () => {
  it('names the climb in the bar and its grade under it, and who can watch next to the log', () => {
    open();
    expect([bar('title'), screen.getByTestId('post-about').textContent]).toEqual(['Floats Your Boat', 'V3 · 40°']);
    expect(screen.getByTestId('post-place').textContent).toMatch(/^Your logbook · Everyone can watch/);
  });

  it('has trim, sound, crop, log and board, and nothing for Instagram', () => {
    open();
    const names = screen.getAllByRole('button').map((each) => each.getAttribute('aria-label') ?? each.textContent);
    expect(names.join()).not.toMatch(/Edit|Sticker|Cover|Text|Instagram/);
    expect(document.body.textContent).not.toMatch(/Instagram|Reels|recognise/);
  });

  it.each([
    ['a private account', { isPrivate: true }, {}, 'Everyone can watch'],
    ['a spray wall', {}, { boardName: 'spray' }, 'Anyone who can see this wall can watch'],
    ['an account that has not answered', null, {}, 'Whoever can see your log can watch'],
  ])('says who it is for on %s', (_what, account, climb, line) => {
    phone.account = account ? { enabled: true, isPrivate: false, ...account } : undefined;
    open({ climb: { ...draft().target.climb, ...climb } });
    expect(screen.getByTestId('post-place').textContent).toContain(line);
  });

  it('posts what is on the screen, once, and stops the preview for it', async () => {
    open();
    becomes('try.mov', 'readyToPlay', 19);
    await tap('Play');
    fireEvent.click(screen.getByRole('switch', { name: 'Sound' }));
    phone.copy = () => new Promise(() => {});
    const post = screen.getByRole('button', { name: 'Post' });
    fireEvent.click(post);
    fireEvent.click(post);
    await settled();
    expect(phone.posted).toEqual([
      expect.objectContaining({ uri: 'try.mov', clipMs: 19_000, edit: expect.objectContaining({ muted: false }) }),
    ]);
    expect(newest('try.mov').playing).toBe(false);
    // Nothing on the page moves while the queue makes its copy, and nobody leaves half way.
    expect(document.querySelector('[data-touch="none"]')).toBeTruthy();
    await tap('cancel');
    pressBack();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes at once when there is nothing to lose, by Cancel or by Android’s Back', async () => {
    open();
    await tap('cancel');
    pressBack();
    await settled();
    expect([onClose.mock.calls.length, phone.questions]).toEqual([2, []]);
  });

  it('asks before it throws an edit away', async () => {
    open();
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    pressBack();
    await settled();
    expect([onClose.mock.calls.length, phone.questions.length]).toEqual([0, 1]);
    phone.discards = true;
    await tap('cancel');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves Back alone while something else is on top', () => {
    phone.focused = false;
    open();
    expect(native.back).toEqual([]);
  });

  it('keeps the video and the edit when it could not be posted', async () => {
    phone.copy = () => Promise.reject(new PostNotQueued('phone-full'));
    open();
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    await tap('Post');
    expect(screen.getByRole('alert').textContent).toBe('This phone is full. Free up some space and try again.');
    expect(screen.getByTestId('post-end').getAttribute('aria-label')).toBe('End, 18.9 seconds');
    phone.copy = null;
    await tap('Post');
    expect(phone.receipt).toMatchObject({ toWatch: { video: { id: 'one' } } });
  });

  it('does not promise a signed-out climber that the video waits here, for signing in closes this', async () => {
    phone.copy = () => Promise.reject(new PostNotQueued('signed-out'));
    open();
    await tap('Post');
    expect(screen.getByRole('alert').textContent).toBe('Sign in, then pick your video again.');
  });

  it('shows frames only where session replay can not see them', async () => {
    open();
    becomes('try.mov', 'readyToPlay', 19);
    newest('try.mov').generateThumbnailsAsync = async () => ['a still'];
    const allMasked = () => screen.getAllByTestId('frames').every((frame) => frame.closest('[data-testid="masked"]'));
    // The video, and the strip under it.
    expect(screen.getAllByTestId('frames').length).toBeGreaterThan(1);
    expect(allMasked()).toBe(true);
  });

  it('says it when this phone can not play the video, and still lets it be posted', async () => {
    open();
    becomes('try.mov', 'error');
    expect(screen.getByText('This phone can’t play this video.')).toBeTruthy();
    await tap('Play');
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Play' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Post' }).hasAttribute('disabled')).toBe(false);
  });

  it('closes again for a link to a draft that is gone', () => {
    render(<PostVideoScreen id="gone" onClose={onClose} />);
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.body.textContent).toBe('');
  });

  it('takes the picked file along when it goes', async () => {
    const { unmount } = open();
    unmount();
    await settled();
    expect(phone.released).toEqual([['try.mov', 1, false]]);
    openScreen();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('after Post', () => {
  it('opens the page of the video in place of this one, with the video as it was picked for Instagram', async () => {
    const { unmount } = open();
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds earlier');
    await tap('Post');
    expect(phone.receipt).toMatchObject({ replaces: true, toWatch: { video: { id: 'one' } } });
    const original = phone.receipt?.toWatch.justPosted?.original;
    expect(original).toMatchObject({
      uri: 'try.mov',
      width: 1080,
      height: 1920,
      clipMs: 19_000,
      edit: { trim: { startMs: 0, endMs: 18_900 } },
      isPosted: true,
      isLent: false,
      target: { climb: { name: 'Floats Your Boat' }, caption: 'Floats Your Boat V3 @ 40°' },
    });
    unmount();
    await settled();
    // Instagram can still ask for it, so it is that page that lets it go.
    expect(phone.released).toEqual([]);
    original?.onOpened?.();
    original?.release?.();
    expect(phone.released).toEqual([['try.mov', 1, true]]);
  });

  it('just closes when the post was gone in the same moment', async () => {
    phone.isGone = true;
    open();
    await tap('Post');
    expect([onClose.mock.calls.length, phone.receipt]).toEqual([1, null]);
  });
});

describe('a saved send', () => {
  async function openSaved(edit: VideoEdit, savedTrim: VideoEdit['trim'], seconds = 120) {
    const archive = { owner: 'alex', edit, savedTrim, current: () => true, saveCrop: () => {}, onQueued: () => {} };
    openPostVideo({ ...draft(), video: { ...draft().video, seconds }, archive });
    openScreen();
    await act(async () => vi.dynamicImportSettled());
    becomes('try.mov', 'readyToPlay', seconds);
    await settled();
  }
  const says = (words: string | RegExp) => screen.queryByText(words) !== null;

  it('says what the post leaves out of the part they saved, while they trim', async () => {
    const edit = { ...defaultEdit(120_000), trim: { startMs: 24_000, endMs: 84_000 } };
    await openSaved(edit, { startMs: 24_000, endMs: 98_000 });
    expect(says('This post skips 14 seconds at the end of your saved clip.')).toBe(true);
    // At most a minute goes up, so the start moves along with the end.
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds later');
    expect(says('This post skips 0.1 seconds at the start and 13.9 seconds at the end of your saved clip.')).toBe(true);
    expect(phone.posted).toEqual([]);
  });

  it.each([20_000, 60_000, 60_001])('says nothing about zero seconds of a clip of %i ms', async (duration) => {
    const savedTrim = { startMs: 40_000, endMs: 40_000 + duration };
    const trim = { ...savedTrim, startMs: Math.max(savedTrim.startMs, savedTrim.endMs - 60_000) };
    await openSaved({ ...defaultEdit(120_000), trim }, savedTrim);
    expect(says(/your saved clip/)).toBe(false);
    await tap('double tap: post-end');
    await tap('End, 0.1 seconds later');
    expect(says('This post includes footage outside your saved clip.')).toBe(true);
    await tap('End, 0.1 seconds earlier');
    expect(says(/outside your saved clip/)).toBe(false);
  });
});

it('holds on to the log that is on the page, from the first change on', async () => {
  open();
  expect(pins.count).toBe(0);
  await tap('double tap: post-end');
  await tap('End, 0.1 seconds earlier');
  expect(pins.count).toBeGreaterThan(0);
});
