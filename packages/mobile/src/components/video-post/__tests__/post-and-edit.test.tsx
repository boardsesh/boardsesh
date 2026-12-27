// @vitest-environment jsdom
//
// The editor between Post and On its way: what it changes, who gets that, and what an older build does. The
// editor's own tabs are in video-editor/__tests__.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultEdit, type VideoEdit } from '@boardsesh/video-edit';
import type { ClimbHighlight } from '../../../lib/climb-share-target';
import type { PostView } from '../../../lib/video-post/post-views';
import type { ReelShare, ReelSource } from '../use-reel-share';

const { phone } = vi.hoisted(() => ({
  phone: {
    canDraw: true,
    hasInstagram: true,
    posted: [] as { edit: unknown }[],
    /** What the queue says about it. */
    post: null as Partial<PostView> | null,
    /** What On its way asked to share, the last time. */
    source: null as ReelSource | null,
    /** How that goes. */
    reel: {} as Partial<ReelShare>,
    made: 0,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-video', async () => (await import('../../video-compare/__tests__/fake-video')).expoVideo);
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `made-${(phone.made += 1)}` }));
vi.mock('expo-router', () => ({ router: { push: () => {} }, useIsFocused: () => true }));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: [] }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: { children?: ReactNode }) => children }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../video-compare/pick-videos', () => ({}));
vi.mock('../../../../modules/video-cut/src', () => ({ VideoCutError: Error, isVideoCutAvailable: () => true }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V3', gradeFormat: 'v' }),
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-keyboard-height', () => ({ useKeyboardHeight: () => 0 }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: undefined }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../../../lib/instagram-share', () => ({
  hasInstagramShareModule: () => true,
  isInstagramAvailable: async () => phone.hasInstagram,
  isReelVideoAvailable: async () => true,
  isBetaReelAvailable: async () => true,
}));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/video-edit/exporter', () => ({
  canDrawOnVideo: () => phone.canDraw,
  canOpenVideo: () => phone.canDraw,
  cropTools: () => ({ canCrop: phone.canDraw, canZoom: phone.canDraw }),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  useVideoPost: () => phone.post,
  useVideoPosts: () => [],
  videoPostActions: {
    post: async (input: { edit: unknown }) => {
      phone.posted.push(input);
      return 'one';
    },
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async () => false,
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../highlight-share/HighlightBoardThumbnail', () => ({
  HighlightBoardThumbnail: () => <i data-testid="board-art" />,
}));
vi.mock('../../highlight-share/StickerPreview', () => ({ StickerPreview: () => null }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../ArchiveDraft', () => ({
  default: ({ source, children }: { source: object; children: (source: object) => ReactNode }) => children(source),
}));
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../use-who-watches', () => ({ useWhoWatches: () => 'everyone' }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
vi.mock('../use-reel-share', () => ({
  useReelShare: (source: ReelSource): ReelShare => {
    phone.source = source;
    return {
      state: 'ready',
      choices: ['none'],
      choice: 'none',
      choose: () => {},
      stickerImage: undefined,
      plan: { cut: false, extra: 'none', fit: 'ok' },
      isSharing: false,
      failure: null,
      hasOpened: false,
      share: () => {},
      making: null,
      ...phone.reel,
    };
  },
}));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ ask: () => {}, sheet: null }) }));
vi.mock('../use-reel-link-sheet', () => ({ useReelLinkSheet: () => ({ open: () => {}, sheet: null }) }));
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

import { setSetting } from '../../../settings/hooks';
import { editorTabsStore } from '../../../lib/video-edit/editor-tabs';
import { becomes, players } from '../../video-compare/__tests__/fake-video';
import { openPostVideo, type VideoDraft } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';
import { native, pins, pressBack, resetNative } from './fake-native';

const PLAIN = { version: 1, muted: false, coverAtMs: null, layers: [], trim: { startMs: 0, endMs: 19_000 } };
const NEXT = 'Share it to Instagram on the next screen.';
const NEXT_DRAWN = /only go on your Instagram copy, on the next screen/;
const onClose = vi.fn();
const settled = () => act(async () => {});
const says = (words: string | RegExp) => screen.queryByText(words) !== null;
const tap = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const goTo = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const title = () => screen.getByTestId('sheet-top-bar-title').textContent;

async function open(sticker: Partial<ClimbHighlight> | null = {}, seconds = 19, archive?: VideoDraft['archive']) {
  const at = phone.made + 1;
  openPostVideo({
    target: {
      climb: { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false },
      difficulty: '6a/V3',
      isHidden: false,
      sticker: sticker as ClimbHighlight | null,
      frames: 'p1r12',
      caption: 'V3',
    },
    video: { uri: 'try.mov', seconds, width: 1080, height: 1920, bytes: 1 },
    bytes: 1,
    filmedMs: null,
    archive,
  });
  render(<PostVideoScreen id={`made-${at}`} onClose={onClose} />);
  if (archive) {
    await act(async () => vi.dynamicImportSettled());
  }
  becomes('try.mov', 'readyToPlay', seconds);
  await settled();
}

beforeEach(() => {
  resetNative();
  pins.count = 0;
  players.length = 0;
  onClose.mockClear();
  setSetting('videoFirstSticker', 'board');
  editorTabsStore.restoreDefaults();
  Object.assign(phone, { canDraw: true, hasInstagram: true, posted: [], post: null, source: null, reel: {}, made: 0 });
});
afterEach(cleanup);

describe('Edit', () => {
  it('explains a missing finish on a saved send, even after leaving the full editor', async () => {
    await open(null, 120, {
      owner: 'alex',
      edit: { ...defaultEdit(120_000), trim: { startMs: 24_000, endMs: 84_000 }, muted: true },
      savedTrim: { startMs: 24_000, endMs: 98_000 },
      current: () => true,
      onQueued: vi.fn(),
    });
    expect(says('This post skips 14 seconds at the end of your saved clip.')).toBe(true);
    await tap('Edit');
    await tap('End, 0.1 seconds later');
    await tap('Done');
    expect(says('This post skips 0.1 seconds at the start and 13.9 seconds at the end of your saved clip.')).toBe(true);
    expect(phone.posted).toEqual([]);
  });

  it.each([20_000, 60_000, 60_001])('avoids a zero-second warning for a saved clip of %i ms', async (duration) => {
    const savedTrim = { startMs: 40_000, endMs: 40_000 + duration };
    const trim = { ...savedTrim, startMs: Math.max(savedTrim.startMs, savedTrim.endMs - 60_000) };
    await open(null, 120, {
      owner: 'alex',
      edit: { ...defaultEdit(120_000), trim, muted: true },
      savedTrim,
      current: () => true,
      onQueued: vi.fn(),
    });
    expect(says(/your saved clip/)).toBe(false);
    await tap('Start, 0.1 seconds earlier');
    expect(says('This post includes footage outside your saved clip.')).toBe(true);
    await tap('Start, 0.1 seconds later');
    expect(says(/outside your saved clip/)).toBe(false);
  });

  it('opens on the video that is there, and comes back to Post with what was changed', async () => {
    await open();
    await tap('Edit');
    expect([title(), players.length]).toEqual(['Edit', 1]);
    await tap('Start, 0.1 seconds later');
    await tap('Done');
    expect([title(), says('0:18 of 0:19')]).toEqual(['Floats Your Boat', true]);
  });

  it('holds on to the log that is on the page, from the first change on', async () => {
    await open();
    expect(pins.count).toBe(0);
    await tap('Edit');
    await tap('Start, 0.1 seconds later');
    expect(pins.count).toBeGreaterThan(0);
  });

  it('keeps Back to itself while it is open', async () => {
    await open();
    await tap('Edit');
    await act(async () => pressBack());
    expect([title(), onClose.mock.calls.length]).toEqual(['Floats Your Boat', 0]);
    await act(async () => pressBack());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('is gone when the climber hid every tab', async () => {
    (['trim', 'stickers', 'text', 'layout', 'cover'] as const).forEach((tab) => editorTabsStore.setVisible(tab, false));
    await open();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

describe('what Boardsesh gets', () => {
  it('is the plain video, whatever is on the one for Instagram', async () => {
    await open();
    await tap('Edit');
    goTo('Stickers');
    await tap('Flash');
    goTo('Layout');
    fireEvent.click(screen.getByRole('radio', { name: 'Fit' }));
    await tap('Done');
    await tap('Post');
    expect(phone.posted[0].edit).toEqual(PLAIN);
    expect(Object.keys(phone.posted[0].edit as object)).not.toContain('layout');
    expect(phone.source?.edit).toMatchObject({
      layers: [{ kind: 'flash' }, { kind: 'board' }],
      layout: { fit: 'fit' },
    });
  });
});

describe('what Instagram gets', () => {
  const post = async () => {
    await tap('Post');
    const { startsWith, draw } = phone.source ?? {};
    return { startsWith, isDrawn: typeof draw === 'function' };
  };

  it('is a board to move around there, as long as nobody touched the first one', async () => {
    await open();
    expect(says(NEXT)).toBe(true);
    expect(await post()).toEqual({ startsWith: 'beta', isDrawn: false });
  });

  it('has the stickers in it once there is more, and Post says so first', async () => {
    await open();
    await tap('Edit');
    goTo('Stickers');
    await tap('Flash');
    await tap('Done');
    expect([says(NEXT_DRAWN), says(NEXT)]).toEqual([true, false]);
    expect(await post()).toEqual({ startsWith: 'none', isDrawn: true });
    // Laid out beside the screen, for its picture.
    expect(screen.getByTestId('sticker-sheet').textContent).toContain('V3 · 40°');
  });

  it('has the first sticker too, so Post says where it goes once they have seen it in the editor', async () => {
    await open();
    expect([says(NEXT_DRAWN), says(NEXT)]).toEqual([false, true]);
    await tap('Edit');
    await tap('Done');
    expect([says(NEXT_DRAWN), says(NEXT)]).toEqual([true, false]);
    // Nobody touched it, so it is still the one to move around there.
    expect(await post()).toEqual({ startsWith: 'beta', isDrawn: false });
  });

  it('is nothing on top once the first sticker was taken off', async () => {
    await open();
    await tap('Edit');
    goTo('Stickers');
    await tap('Board');
    await tap('Remove');
    await tap('Done');
    expect(await post()).toEqual({ startsWith: 'none', isDrawn: false });
  });

  it.each([
    ['nameGrade', 'text'],
    ['none', 'none'],
  ] as const)('starts with what is picked in Settings: %s', async (first, startsWith) => {
    setSetting('videoFirstSticker', first);
    await open();
    expect(await post()).toEqual({ startsWith, isDrawn: false });
  });

  it('is the picked video with their edit, or the queue’s copy with the queue’s own', async () => {
    // Of a large video the queue has only the part that was kept.
    const edit = { ...PLAIN, trim: { startMs: 0, endMs: 8_000 }, coverAtMs: 5_000 } as VideoEdit;
    phone.post = { uri: 'kept.mp4', edit, clipMs: 8_032, isCut: true, status: { kind: 'queued' } };
    await open();
    await tap('Post');
    expect(phone.source).toMatchObject({
      pickedUri: 'try.mov',
      edit: { trim: { startMs: 0, endMs: 19_000 }, coverAtMs: null },
      kept: { uri: 'kept.mp4', edit, clipMs: 8_032, isCut: true },
    });
  });

  it('starts with the board when they put it before the video, and says when that is too long for Reels', async () => {
    await open({}, 90);
    await tap('Edit');
    goTo('Stickers');
    await tap('Board');
    fireEvent.click(screen.getByRole('radio', { name: 'Before' }));
    await tap('Done');
    expect(says(/With the board first it’s over 60 seconds.*Trim the video a little/)).toBe(true);
    phone.reel = { plan: { cut: true, extra: 'none', fit: 'too-long-with-board' }, drawn: { sharePlain: () => {} } };
    expect(await post()).toEqual({ startsWith: 'none', isDrawn: true });
    // It is posted, and that one has no board. For Instagram it can still go without.
    expect(phone.posted[0].edit).toMatchObject({ layers: [] });
    expect(says(/With the board first it’s over 60 seconds.*You can share it without your stickers/)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Share to Reels' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Share without them' })).toBeTruthy();
  });

  describe('for a climb on a spray wall, which has no sticker there to move around', () => {
    it('is a copy with the name and grade in it, also when nobody touched that', async () => {
      await open(null);
      expect(says(NEXT)).toBe(true);
      await tap('Edit');
      goTo('Stickers');
      await tap('Name and grade');
      await tap('Done');
      expect(says(NEXT_DRAWN)).toBe(true);
      expect(await post()).toEqual({ startsWith: 'none', isDrawn: true });
      expect(screen.getByTestId('sticker-sheet').textContent).toContain('V3 · 40°');
    });

    it('is that same copy when Settings put it on, and Post says so without the editor', async () => {
      setSetting('videoFirstSticker', 'nameGrade');
      await open(null);
      expect(says(NEXT_DRAWN)).toBe(true);
      expect(await post()).toEqual({ startsWith: 'none', isDrawn: true });
    });

    it('is the plain video as long as nothing is on it', async () => {
      await open(null);
      expect(await post()).toEqual({ startsWith: 'none', isDrawn: false });
    });
  });

  it.each([
    ['The sticker didn’t load. Try again, or pick None.', ['beta', 'text', 'none']],
    ['The sticker didn’t load. Try again.', ['beta', 'text']],
  ] as const)(
    'offers None for a sticker that did not load only on a phone that can do None: %s',
    async (line, choices) => {
      phone.reel = { choices, choice: 'beta', stickerImage: null };
      await open();
      await post();
      expect(says(line)).toBe(true);
    },
  );

  it('is told apart on a phone without Instagram, where stickers would go nowhere', async () => {
    phone.hasInstagram = false;
    await open();
    expect(says(/Instagram/)).toBe(false);
    await tap('Edit');
    goTo('Stickers');
    await tap('Send');
    await tap('Done');
    expect(says('Stickers, text and layout only show on Instagram, and it isn’t on this phone.')).toBe(true);
  });
});

describe('a video under three seconds, which Reels does not take', () => {
  const PLAIN_WORDS = 'Reels need at least 3 seconds.';
  const WITH_STICKERS = 'Stickers, text and layout only show on Instagram, and Reels need at least 3 seconds.';

  it('is told so on Post, and with the stickers in it once there are some', async () => {
    await open({}, 2);
    expect([says(PLAIN_WORDS), says(WITH_STICKERS)]).toEqual([true, false]);
    await tap('Edit');
    goTo('Stickers');
    expect(says(WITH_STICKERS)).toBe(true);
    await tap('Flash');
    await tap('Done');
    expect([says(PLAIN_WORDS), says(WITH_STICKERS)]).toEqual([false, true]);
  });
});

describe('making that copy', () => {
  const drawn = { sharePlain: vi.fn() };
  const share = vi.fn();
  const follow = async (reel: Partial<ReelShare>) => {
    phone.reel = { share, ...reel };
    await open();
    await tap('Post');
  };

  it.each([
    ['with stickers', { drawn }],
    ['of only the kept part', {}],
  ])('says how far it is, once out loud, and can be stopped: one %s', async (_what, reel) => {
    const stop = vi.fn();
    await follow({ ...reel, isSharing: true, making: { percent: 42, stop } });
    expect(says('Making your video, 42%. Keep Boardsesh open.')).toBe(true);
    expect(native.said).toContain('Making your video. Keep Boardsesh open.');
    await tap('Cancel');
    expect(stop).toHaveBeenCalledOnce();
  });

  it.each([
    ['drawing', /Try again, or share it without them/],
    ['phone-full', /This phone is full/],
    // They asked for it without them, and that didn't work either.
    ['clip', /ready for Instagram/],
    ['instagram', /Instagram didn’t open/],
  ] as const)('offers it plain, or once more with them, when it fails: %s', async (failure, words) => {
    await follow({ drawn, failure });
    expect(says(words)).toBe(true);
    await tap('Try again');
    expect(share).toHaveBeenCalled();
    drawn.sharePlain.mockClear();
    await tap('Share without them');
    expect(drawn.sharePlain).toHaveBeenCalledOnce();
  });

  it('offers only another try when the plain video is too short for Reels', async () => {
    await follow({ drawn: { sharePlain: null }, failure: 'drawing' });
    expect([says(/ready for Instagram/), says(/share it without them/)]).toEqual([true, false]);
    expect(screen.queryByRole('button', { name: 'Share without them' })).toBeNull();
    await tap('Try again');
    expect(share).toHaveBeenCalled();
  });
});

describe('an app from before the stickers', () => {
  beforeEach(() => {
    phone.canDraw = false;
  });

  it('has trim, sound and cover in the editor, and keeps the sticker of Instagram’s own', async () => {
    await open();
    await tap('Edit');
    expect(screen.getAllByRole('tab').map(({ textContent }) => textContent)).toEqual(['Trim', 'Cover']);
    expect(screen.queryByTestId('board-art')).toBeNull();
    goTo('Cover');
    await tap('Cover, 0.1 seconds later');
    await tap('Done');
    expect([says(NEXT), says(NEXT_DRAWN)]).toEqual([true, false]);
    await tap('Post');
    expect(phone.posted[0].edit).toMatchObject({ coverAtMs: expect.any(Number), layers: [] });
    expect(phone.source).toMatchObject({ startsWith: 'beta', draw: null });
  });
});
