// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import type { PostView } from '../../../lib/video-post/post-views';
import type { ReelShare } from '../use-reel-share';

const { phone } = vi.hoisted(() => ({
  phone: {
    account: { enabled: true, isPrivate: false } as { enabled: boolean; isPrivate: boolean } | undefined,
    posts: [] as PostView[],
    posted: [] as unknown[],
    done: [] as string[],
    /** What the queue does with a new video, when it does not just take it. */
    copy: null as (() => Promise<string>) | null,
    /** A frame of the copy in the queue. */
    ownStill: null as string | null,
    pushed: [] as { params: { id: string } }[],
    released: [] as unknown[],
    questions: [] as string[],
    discards: false,
    copied: [] as string[],
    links: [] as unknown[],
    reel: null as ReelShare | null,
    /** Tells the screen that Instagram opened with the video. */
    opened: () => {},
    focused: true,
    askRules: () => {},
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
vi.mock('expo-clipboard', () => ({ setStringAsync: async (text: string) => phone.copied.push(text) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'draft' }));
vi.mock('expo-router', () => ({
  router: { push: (to: { params: { id: string } }) => phone.pushed.push(to) },
  useIsFocused: () => phone.focused,
}));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: [] }) }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
// The editor has its own tests. This phone's build is from before it could draw.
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
  useVideoPost: (id: string) => phone.posts.find((post) => post.id === id) ?? null,
  useVideoPosts: () => phone.posts,
  videoPostActions: {
    post: (input: unknown) => {
      phone.posted.push(input);
      return phone.copy ? phone.copy() : Promise.resolve('one');
    },
    allowMobileData: (id: string) => phone.done.push(`mobile data for ${id}`),
    waitForWifi: (id: string) => phone.done.push(`Wi-Fi for ${id}`),
    discard: (id: string) => phone.done.push(`discard ${id}`),
    tryAgain: (id: string) => {
      phone.done.push(`again ${id}`);
      return 'two';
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
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: (post: unknown) => (post ? phone.ownStill : null) }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../use-log-audience', () => ({ useLogAudience: () => ({ audience: 'public', canChange: false }) }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
vi.mock('../use-reel-share', () => ({
  useReelShare: ({ onOpened }: { onOpened: () => void }) => {
    phone.opened = onOpened;
    return phone.reel;
  },
}));
// What Post says about Reels, and that On its way agrees, is in reel-line.test.tsx.
vi.mock('../use-reel-handoff', () => ({
  useReelHandoff: () => ({ state: 'ready', choices: ['none'], alone: true }),
  useReelPlan: () => ({ cut: false, extra: 'none', fit: 'ok' }),
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: ({ isHidden }: { isHidden: boolean | null }) => isHidden }));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ ask: phone.askRules, sheet: null }) }));
vi.mock('../use-reel-link-sheet', () => ({
  useReelLinkSheet: () => ({ open: (to: unknown) => phone.links.push(to), sheet: null, isAdded: false }),
}));
vi.mock('../../highlight-share/HighlightBoardThumbnail', () => ({ HighlightBoardThumbnail: () => null }));
vi.mock('../../highlight-share/StickerPreview', () => ({
  StickerPreview: ({ sticker }: { sticker: string }) => <i data-testid="sticker">{sticker}</i>,
}));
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

import { PostNotQueued } from '../../../lib/video-post/post-engine-io';
import { becomes, newest, players } from '../../video-compare/__tests__/fake-video';
import { openPostVideo, type VideoDraft } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';
import { native, pressBack, resetNative } from './fake-native';
import { READY } from './fake-reel';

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
const bar = (part: 'leading' | 'trailing' | 'title' | 'subtitle') =>
  screen.queryByTestId(`sheet-top-bar-${part}`)?.textContent ?? null;
const inQueue = (status: PostStatus, changes: Partial<PostView> = {}) => {
  phone.posts = [
    { id: 'one', status, percent: 62, clipMs: 19_000, bytes: 140_000_000, uri: 'kept', ...changes } as PostView,
  ];
};
/** From Post to On its way, with the queue saying `status`. */
async function send(status: PostStatus, changes?: Partial<PostView>) {
  inQueue(status, changes);
  const view = open();
  becomes('try.mov', 'readyToPlay', 19);
  await tap('Post');
  return view;
}
const UPLOADING: PostStatus = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };

beforeEach(() => {
  resetNative();
  players.length = 0;
  onClose.mockClear();
  Object.assign(phone, {
    account: { enabled: true, isPrivate: false },
    posts: [],
    posted: [],
    done: [],
    copy: null,
    ownStill: null,
    pushed: [],
    released: [],
    questions: [],
    discards: false,
    copied: [],
    links: [],
    reel: READY,
    focused: true,
  });
});
afterEach(cleanup);

describe('Post', () => {
  it('names the climb, its grade and who can watch, in the bar and on the page', () => {
    open();
    expect([bar('title'), bar('subtitle')]).toEqual(['Floats Your Boat', 'V3 · 40° · Everyone can watch']);
    const row = screen.getByTestId('post-audience');
    expect(within(row).getByText('Everyone can watch this on Floats Your Boat.')).toBeTruthy();
    expect(within(row).getByText('Check anyone you can recognise is fine with it.')).toBeTruthy();
  });

  it.each([
    ['a private account', { isPrivate: true }, {}, 'V3 · 40° · Only your followers can watch', /Only your followers/],
    ['a spray wall', {}, { boardName: 'spray' }, 'V3 · 40°', /Anyone who can see this wall/],
    ['an account that has not answered', null, {}, 'V3 · 40°', /^Whoever can see your log can watch this on/],
  ])('says who it is for on %s', (_what, account, climb, subtitle, line) => {
    phone.account = account ? { enabled: true, isPrivate: false, ...account } : undefined;
    open({ climb: { ...draft().target.climb, ...climb } });
    expect(bar('subtitle')).toBe(subtitle);
    expect(within(screen.getByTestId('post-audience')).getByText(line)).toBeTruthy();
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
      expect.objectContaining({ uri: 'try.mov', clipMs: 19_000, edit: expect.objectContaining({ muted: true }) }),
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
    await tap('Start, 0.1 seconds later');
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
    await tap('Start, 0.1 seconds later');
    await tap('Post');
    expect(screen.getByRole('alert').textContent).toBe('This phone is full. Free up some space and try again.');
    expect(screen.getByText('0:18 of 0:19')).toBeTruthy();
    phone.copy = null;
    await tap('Post');
    expect(screen.getByTestId('post-status')).toBeTruthy();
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
    await tap('Post');
    expect(screen.getAllByTestId('frames')).toHaveLength(1);
    expect(allMasked()).toBe(true);
  });

  it('shows the picture of its own copy when no frame could be read before Post', async () => {
    phone.ownStill = 'read later';
    await send(UPLOADING);
    expect(screen.getAllByTestId('frames')).toHaveLength(1);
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

describe('On its way', () => {
  it('says how far it is, and has Share to Reels in the bar from the start', async () => {
    await send(UPLOADING);
    expect([bar('title'), bar('leading'), bar('trailing')]).toEqual(['On its way', 'close', 'Share to Reels']);
    expect(screen.getByTestId('post-status').textContent).toBe('Uploading, 62%. You can close this.');
    expect(screen.getByText('Instagram opens with your video. Tap Share there.')).toBeTruthy();
    expect(native.said).toEqual(['Uploading. You can close this.']);
    await tap('Share to Reels');
    expect(READY.share).toHaveBeenCalled();
    // The preview is gone, and its player with it.
    expect(screen.queryByTestId('post-strip')).toBeNull();
    await tap('close');
    expect([onClose.mock.calls.length, phone.done]).toEqual([1, []]);
  });

  it('speaks up when something changes, not for every percentage', async () => {
    const { rerender } = await send(UPLOADING);
    const next = (status: PostStatus, percent: number) => {
      inQueue(status, { percent });
      rerender(<PostVideoScreen id="draft" onClose={onClose} />);
    };
    next(UPLOADING, 63);
    next(UPLOADING, 90);
    expect(screen.getByTestId('post-status').textContent).toContain('90%');
    next({ kind: 'live' }, 100);
    expect(bar('title')).toBe('Posted');
    expect(native.said).toEqual(['Uploading. You can close this.', 'It’s on the climb. Everyone can watch.']);
  });

  it('asks about mobile data with the size of what is sent, not of what was picked', async () => {
    await send({ kind: 'mobile-data-question' }, { bytes: 44_000_000 });
    expect(screen.getByText('Use mobile data?')).toBeTruthy();
    expect(screen.getByText(/^This video is 4\d(\.\d+)? MB\.$/)).toBeTruthy();
    await tap('Wait for Wi-Fi');
    await tap('Post now');
    expect(phone.done).toEqual(['Wi-Fi for one', 'mobile data for one']);
  });

  it('says what waiting for Wi-Fi asks of them, and still takes the other answer', async () => {
    await send({ kind: 'waiting-for-wifi' });
    expect(screen.getByTestId('post-status').textContent).toBe('Waiting for Wi-Fi. Open Boardsesh when you’re on it.');
    expect(screen.queryByRole('button', { name: 'Wait for Wi-Fi' })).toBeNull();
    await tap('Post now');
    expect(phone.done).toEqual(['mobile data for one']);
  });

  it('offers what helps when it did not post, and follows the new try', async () => {
    const { rerender } = await send({ kind: 'failed', reason: 'expired', canTryAgain: true });
    expect(bar('title')).toBe('Didn’t post');
    await tap('Try again');
    inQueue({ kind: 'queued' }, { id: 'two' });
    rerender(<PostVideoScreen id="draft" onClose={onClose} />);
    expect(screen.getByTestId('post-status').textContent).toBe('Next up. You can close this.');
    expect(phone.done).toEqual(['again one']);
  });

  it('has the rules to read, in place of Try again, for one that waits for those', async () => {
    phone.askRules = vi.fn();
    await send({ kind: 'failed', reason: 'rules', canTryAgain: true });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await tap('See the rules');
    expect(phone.askRules).toHaveBeenCalledOnce();
    // It goes on by itself once they agree.
    expect(phone.done).toEqual([]);
  });

  it('has no Try again where that can not help, and always a way to take it back', async () => {
    await send({ kind: 'failed', reason: 'no-video', canTryAgain: false });
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await tap('Remove this video');
    expect([phone.done, onClose.mock.calls.length]).toEqual([['discard one'], 1]);
  });

  it('copies the caption, and takes the link of the reel later', async () => {
    await send(UPLOADING);
    // On an iPhone the video goes over the clipboard, so a caption that was copied before is gone.
    expect(screen.getByText(/^Instagram starts .* Once your video is open there, come back, tap Copy/)).toBeTruthy();
    await tap('Copy caption');
    expect(phone.copied).toEqual(['Floats Your Boat V3 @ 40°']);
    expect(screen.getByRole('button', { name: 'Caption copied' })).toBeTruthy();
    await tap('Add the reel link');
    expect(phone.links).toEqual([{ boardName: 'kilter', climbUuid: 'abc', angle: 40 }]);
  });

  it('offers the caption again once Instagram has opened, and leaves Android time to read the picked file', async () => {
    const { unmount } = await send(UPLOADING);
    await tap('Copy caption');
    act(() => phone.opened());
    expect(screen.getByRole('button', { name: 'Copy caption' })).toBeTruthy();
    unmount();
    await settled();
    expect(phone.released).toEqual([['try.mov', 1, true]]);
  });

  it('says on Android that the caption is copied by itself', async () => {
    native.os = 'android';
    await send(UPLOADING);
    expect(screen.getByText(/We copy this one when it opens/)).toBeTruthy();
  });

  it('moves the button to a row once Instagram has opened, and never says it was posted there', async () => {
    phone.reel = { ...READY, hasOpened: true };
    await send(UPLOADING);
    expect(bar('trailing')).toBeNull();
    await tap('Open Instagram again');
    expect(document.body.textContent).not.toMatch(/on Instagram|posted/i);
  });

  it.each([
    ['too short', { plan: { cut: false, extra: 'none', fit: 'too-short' } }, 'Reels need at least 3 seconds.'],
    [
      'too long to go whole',
      { plan: { cut: false, extra: 'whole', fit: 'too-long' } },
      'Instagram would get the whole video, and Reels take up to 60 seconds.',
    ],
    ['no Instagram', { state: 'no-instagram' }, 'Instagram isn’t on this phone. Get it to share this as a reel.'],
    ['an old app', { state: 'old-app' }, 'Update Boardsesh to share this one to Reels.'],
  ] as const)('says plainly why it can not go to Reels: %s', async (_why, changes, line) => {
    phone.reel = { ...READY, ...changes } as ReelShare;
    await send(UPLOADING);
    expect(screen.getByText(line)).toBeTruthy();
    // No button that does nothing, and no caption for nowhere.
    expect(bar('trailing')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy caption' })).toBeNull();
    expect(screen.queryByTestId('sticker')).toBeNull();
    // A reel made some other way still has a link.
    expect(screen.getByRole('button', { name: 'Add the reel link' })).toBeTruthy();
  });

  it.each([
    ['whole', 'Instagram gets the whole video. Trim it there.'],
    ['sound', 'Instagram gets it with sound. Turn it off there.'],
    ['whole-with-sound', 'Instagram gets the whole video, with sound. Change both there.'],
  ] as const)('says what Instagram gets on a phone that can not cut: %s', async (extra, line) => {
    phone.reel = { ...READY, plan: { cut: false, extra, fit: 'ok' } };
    await send(UPLOADING);
    expect(screen.getByText(line)).toBeTruthy();
    expect(bar('trailing')).toBe('Share to Reels');
  });

  it('has a sticker to choose only where there is a choice', async () => {
    await send(UPLOADING);
    expect(
      within(screen.getByRole('radiogroup'))
        .getAllByRole('radio')
        .map((each) => each.textContent),
    ).toEqual(['Board', 'Name and grade', 'None']);
    fireEvent.click(screen.getByRole('radio', { name: 'None' }));
    expect(READY.choose).toHaveBeenCalledWith('none');
    cleanup();
    phone.reel = { ...READY, choices: ['none'], choice: 'none' };
    await send(UPLOADING);
    expect([screen.queryByRole('radiogroup'), screen.queryByTestId('sticker')]).toEqual([null, null]);
  });
});
