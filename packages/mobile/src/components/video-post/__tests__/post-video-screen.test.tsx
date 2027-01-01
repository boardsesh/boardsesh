// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostJob } from '../../../lib/video-post/post-jobs';
import { addJobs, jobProblem, jobsLeft, resetJobs } from './fake-jobs';

const { phone } = vi.hoisted(() => ({
  phone: {
    account: { enabled: true, isPrivate: false } as { enabled: boolean; isPrivate: boolean } | undefined,
    posted: [] as unknown[],
    /** What the queue does with a new video, when it does not just take it. */
    copy: null as (() => Promise<string>) | null,
    pushed: [] as { params: { id: string } }[],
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
vi.mock('../../../lib/connectivity/metered', () => ({ isMeteredNow: async () => true }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: phone.account }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../../../lib/temporary-share-image', () => ({
  releaseClip: (...clip: unknown[]) => phone.released.push(clip),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    add: (jobs: PostJob[]) => addJobs(jobs),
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
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../ArchiveDraft', () => ({
  default: ({ source, children }: { source: unknown; children: (source: unknown) => ReactNode }) => children(source),
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: ({ isHidden }: { isHidden: boolean | null }) => isHidden }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => null }));
vi.mock('../../../lib/climb-videos/own-still', () => ({ readStill: () => new Promise(() => {}) }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../AppMenu', async () => (await import('./fake-native')).controls.AppMenu);
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../use-press-guard', async (original) => (await import('./fake-native')).controls.pressGuard(original));
vi.mock('../../ChromeIconButton', async () => (await import('./fake-native')).controls.ChromeIconButton);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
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
import { native, pins, pressBack, resetNative, styleOf } from './fake-native';
import { video } from '../../../lib/video-post/__tests__/approved-send';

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
  resetJobs();
  players.length = 0;
  onClose.mockClear();
  pins.count = 0;
  Object.assign(phone, {
    account: { enabled: true, isPrivate: false },
    posted: [],
    copy: null,
    pushed: [],
    released: [],
    questions: [],
    discards: false,
    focused: true,
  });
});
afterEach(cleanup);

/** Opens a send of their library. `FILED` is one that was filed as a send for them. */
async function openSend(changes: Partial<ReturnType<typeof video>>) {
  const attempt = { ...video('a'), ...changes };
  const edit = defaultEdit(attempt.durationMs);
  const archive = { owner: 'alex', attempt, edit, current: () => true, saveCrop: () => {}, onQueued: () => {} };
  openPostVideo({ ...draft(), archive });
  openScreen();
  await settled();
}
const FILED = { checkFinishBeforePost: true as const };
const openFiled = () => openSend(FILED);

describe('a saved send', () => {
  it.each([
    ['asks about one that was filed as a send for them', FILED, 'It’s my send'],
    ['asks nothing about one that they said is a send', {}, 'Next'],
  ])('%s', async (_, changes, onward) => {
    await openSend(changes);
    becomes('try.mov', 'readyToPlay', 19);
    const isAsked = onward !== 'Next';
    expect(screen.getByTestId('post-next').textContent).toBe(onward);
    expect(screen.queryByText('Filed for you. Is this your send?') !== null).toBe(isAsked);
    expect(screen.queryByTestId('post-filed') !== null).toBe(isAsked);
    expect(screen.queryByRole('menuitem', { name: 'It was an attempt' }) !== null).toBe(isAsked);
    // Post is on the page after it, so there is no way there without that tap.
    expect(screen.queryByRole('button', { name: 'Post' })).toBeNull();
    await tap(onward);
    await tap('Post');
    expect(jobsLeft()).toHaveLength(1);
  });
});

describe('It’s my send', () => {
  const isOff = () => screen.getByTestId('post-next').hasAttribute('disabled');

  it('waits until there is something to see', async () => {
    await openFiled();
    expect([screen.getByTestId('post-next').textContent, isOff()]).toEqual(['It’s my send', true]);
    becomes('try.mov', 'readyToPlay', 19);
    expect(isOff()).toBe(false);
  });

  it('can’t be said about a video that this phone can’t show, which can still be an attempt', async () => {
    await openFiled();
    becomes('try.mov', 'error');
    expect([screen.queryByText('This phone can’t play this video.') !== null, isOff()]).toEqual([true, true]);
    expect(screen.getByRole('menuitem', { name: 'It was an attempt' })).toBeTruthy();
  });
});

describe('a double tap', () => {
  beforeEach(() => {
    native.isGuarded = true;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());
  const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
  /** Where the thumb is, whatever button is there by now. */
  const press = async () => {
    fireEvent.click(screen.getByTestId(/^(post-next|details-post)$/));
    await wait(0);
  };
  const twice = async () => {
    await press();
    await wait(100);
    await press();
  };

  it.each([
    ['Next', open],
    ['It’s my send', openFiled],
  ])('on %s goes one page on, and never posts', async (_, openIt) => {
    await openIt();
    becomes('try.mov', 'readyToPlay', 19);
    await wait(1000);
    await twice();
    expect([bar('title'), phone.posted, jobsLeft()]).toEqual(['1 send', [], []]);
    await wait(1000);
    await press();
    // One without a private video is on its way by now.
    expect(phone.posted.length || jobsLeft().length).toBe(1);
  });

  it('does nothing on a page that has only just opened', async () => {
    open();
    await wait(100);
    await press();
    expect(bar('title')).toBe('Floats Your Boat');
  });

  it('marks the strip of a long video, and doesn’t take that minute as well', async () => {
    openPostVideo({ ...draft(), video: { ...draft().video, seconds: 120 } });
    openScreen();
    await wait(1000);
    await twice();
    expect([bar('title'), native.said]).toEqual(['Floats Your Boat', ['Drag to pick up to 60 s']]);
    await wait(1000);
    await twice();
    expect([bar('title'), phone.posted]).toEqual(['1 send', []]);
  });

  it('has another button on the next page, so that a press never goes along', async () => {
    open();
    await wait(1000);
    const before = screen.getByTestId('post-next');
    await press();
    expect([before.isConnected, screen.getByTestId('details-post') === before]).toEqual([false, false]);
  });
});

describe('Post', () => {
  it('names the climb in the bar and under the video, and then says who can watch', async () => {
    open();
    expect([bar('title'), screen.getByTestId('post-caption').textContent]).toEqual([
      'Floats Your Boat',
      'Floats Your Boat V3 · 40°',
    ]);
    await tap('Next');
    expect([bar('title'), screen.getByTestId('details-watchers').textContent]).toEqual([
      '1 send',
      'Everyone can watch',
    ]);
  });

  it('keeps what they changed on the way back from the last page, and posts that', async () => {
    open();
    await tap('swipe down on post-end');
    await tap('Next');
    await tap('back');
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    // Leaving still throws it away, so that is asked.
    await tap('close');
    expect([onClose.mock.calls.length, phone.questions.length]).toEqual([0, 1]);
    await tap('Next');
    await tap('Post');
    expect(phone.posted).toMatchObject([{ edit: { trim: { startMs: 0, endMs: 18_500 } } }]);
  });

  it('has nothing for Instagram', () => {
    open();
    const names = screen.getAllByRole('button').map((each) => each.getAttribute('aria-label') ?? each.textContent);
    expect(names.join()).not.toMatch(/Edit|Sticker|Cover|Text|Instagram/);
    expect(document.body.textContent).not.toMatch(/Instagram|Reels|recognise/);
  });

  it.each([
    ['a private account', { isPrivate: true }, {}, 'Everyone can watch'],
    ['a spray wall', {}, { boardName: 'spray' }, 'Anyone who can see this wall can watch'],
    ['an account that has not answered', null, {}, 'Check who sees the log'],
  ])('says who it is for on %s', async (_what, account, climb, line) => {
    phone.account = account ? { enabled: true, isPrivate: false, ...account } : undefined;
    open({ climb: { ...draft().target.climb, ...climb } });
    await tap('Next');
    expect(screen.getByTestId('details-watchers').textContent).toContain(line);
    expect(screen.getByTestId('details-post').closest('footer')?.textContent).toContain(
      'On a public climb, anyone can watch your beta video and see your name, even if your account is private. Your log settings still apply to your notes, tries and date.',
    );
  });

  it('posts what is on the screen, once, and closes without waiting for the queue', async () => {
    open();
    becomes('try.mov', 'readyToPlay', 19);
    await tap('Play');
    fireEvent.click(screen.getByRole('switch', { name: 'Sound' }));
    phone.copy = () => new Promise(() => {});
    await tap('Next');
    const post = screen.getByRole('button', { name: 'Post' });
    fireEvent.click(post);
    fireEvent.click(post);
    await settled();
    expect(phone.posted).toEqual([
      expect.objectContaining({ uri: 'try.mov', clipMs: 19_000, edit: expect.objectContaining({ muted: false }) }),
    ]);
    expect([onClose.mock.calls.length, phone.questions]).toEqual([1, []]);
  });

  it('closes at once when there is nothing to lose, by the bar or by Android’s Back', async () => {
    open();
    await tap('close');
    pressBack();
    await settled();
    expect([onClose.mock.calls.length, phone.questions]).toEqual([2, []]);
  });

  it('asks before it throws an edit away', async () => {
    open();
    await tap('swipe down on post-end');
    pressBack();
    await settled();
    expect([onClose.mock.calls.length, phone.questions.length]).toEqual([0, 1]);
    phone.discards = true;
    await tap('close');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves Back alone while something else is on top', () => {
    phone.focused = false;
    open();
    expect(native.back).toEqual([]);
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
    await tap('Next');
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
  it('goes on without the screen, and lets go of the picked file once the queue has its copy', async () => {
    let isCopied = (_id: string) => {};
    phone.copy = () => new Promise((resolve) => (isCopied = resolve));
    const { unmount } = open();
    await tap('Next');
    await tap('Post');
    unmount();
    await settled();
    expect([phone.posted.length, jobsLeft().length, phone.released]).toEqual([1, 1, []]);
    await act(async () => isCopied('one'));
    expect([jobsLeft(), phone.released]).toEqual([[], [['try.mov', 1, false]]]);
  });

  it('keeps one that the queue could not take, with its file, and says why', async () => {
    phone.copy = () => Promise.reject(new PostNotQueued('phone-full'));
    const { unmount } = open();
    await tap('Next');
    await tap('Post');
    unmount();
    await settled();
    expect([jobProblem(), phone.released]).toEqual(['This phone is full. Free up some space and try again.', []]);
  });
});

describe('a saved send', () => {
  async function openSaved(edit: VideoEdit, savedTrim: VideoEdit['trim'], seconds = 120) {
    const archive = {
      owner: 'alex',
      attempt: video('a'),
      edit,
      savedTrim,
      current: () => true,
      saveCrop: () => {},
      onQueued: () => {},
    };
    openPostVideo({ ...draft(), video: { ...draft().video, seconds }, archive });
    openScreen();
    await act(async () => vi.dynamicImportSettled());
    becomes('try.mov', 'readyToPlay', seconds);
    await settled();
  }
  const hint = () => screen.queryByText('Drag to pick up to 60 s') !== null;
  const next = () => tap('Next');
  const minute = { ...defaultEdit(120_000), trim: { startMs: 24_000, endMs: 84_000 } };
  const LONG = { startMs: 24_000, endMs: 98_000 };

  it('points at the trim first when more than a minute was kept, and takes the minute it has after that', async () => {
    await openSaved({ ...minute, trim: { startMs: 38_000, endMs: 98_000 } }, LONG);
    expect([hint(), native.said]).toEqual([true, []]);
    const outline = () => styleOf(screen.getByTestId('post-trim')).borderColor;
    const before = outline();
    await next();
    expect(outline()).not.toBe(before);
    expect(native.said).toEqual(['Drag to pick up to 60 s']);
    expect(bar('title')).toBe('Floats Your Boat');
    await next();
    expect(bar('title')).toBe('1 send');
  });

  it('goes on at once when they picked the part', async () => {
    await openSaved({ ...minute, trim: { startMs: 38_000, endMs: 98_000 } }, LONG);
    await tap('swipe down on post-end');
    expect(hint()).toBe(false);
    await next();
    expect(bar('title')).toBe('1 send');
  });

  it('says so in one line while the post has more than they kept', async () => {
    await openSaved({ ...minute, trim: { startMs: 40_000, endMs: 60_000 } }, { startMs: 40_000, endMs: 60_000 });
    const line = () => screen.queryByTestId('post-notice')?.textContent ?? null;
    expect(line()).toBeNull();
    await tap('swipe up on post-end');
    expect(line()).toBe('This post includes parts outside your saved trim.');
    await tap('swipe down on post-end');
    expect(line()).toBeNull();
  });

  it.each([20_000, 60_000])('says nothing about a clip of %i ms', async (duration) => {
    const savedTrim = { startMs: 40_000, endMs: 40_000 + duration };
    await openSaved({ ...defaultEdit(120_000), trim: savedTrim }, savedTrim);
    expect(hint()).toBe(false);
    await next();
    expect(bar('title')).toBe('1 send');
  });
});

it('holds on to the log that is on the page, from the first change on', async () => {
  open();
  expect(pins.count).toBe(0);
  await tap('swipe down on post-end');
  expect(pins.count).toBeGreaterThan(0);
});
