// @vitest-environment jsdom
//
// What Post says about Reels against what On its way then offers, with the real plan and the real look
// at the phone behind both. Only the phone itself is fake.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoEdit } from '@boardsesh/video-edit';
import type { PostView } from '../../../lib/video-post/post-views';

const { phone } = vi.hoisted(() => ({
  phone: {
    canCut: true,
    hasInstagram: true as boolean | Promise<boolean>,
    opensAlone: true,
    /** The part that is kept, in seconds. Null for what the editor starts with. */
    kept: null as [number, number] | null,
    /** What the climb itself says, when the video came with a log of it. */
    isDraft: false,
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
vi.mock('expo-crypto', () => ({ randomUUID: () => 'draft' }));
vi.mock('expo-router', () => ({ router: { push: () => {} }, useIsFocused: () => true }));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: [] }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: { children?: ReactNode }) => children }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('@boardsesh/video-edit', async (importOriginal) => {
  const real = await importOriginal<typeof import('@boardsesh/video-edit')>();
  const defaultEdit = (clipMs: number): VideoEdit => {
    const [start, end] = phone.kept ?? [];
    const edit = real.defaultEdit(clipMs);
    return start === undefined || end === undefined
      ? edit
      : { ...edit, trim: { startMs: start * 1000, endMs: end * 1000 } };
  };
  return { ...real, defaultEdit };
});
vi.mock('../../video-compare/pick-videos', () => ({}));
vi.mock('../../../../modules/video-cut/src', () => ({
  VideoCutError: Error,
  cutVideo: async ({ startSeconds, endSeconds }: { startSeconds: number; endSeconds: number }) => ({
    uri: 'cut.mp4',
    seconds: endSeconds - startSeconds,
  }),
  isVideoCutAvailable: () => phone.canCut,
  isVideoEditAvailable: () => false,
  isVideoZoomAvailable: () => false,
  isVideoOpeningAvailable: () => false,
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V3', gradeFormat: 'v' }),
}));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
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
  isReelVideoAvailable: async () => phone.opensAlone,
  isBetaReelAvailable: async () => true,
}));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 1 } }));
vi.mock('../../../lib/video-post/use-video-posts', () => {
  const post = { id: 'one', status: { kind: 'queued' }, percent: 0, clipMs: 1, bytes: 1, uri: 'kept' } as PostView;
  return { useVideoPost: () => post, useVideoPosts: () => [post], videoPostActions: { post: async () => 'one' } };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../highlight-share/render-artwork', () => ({ renderInstagramArtwork: async () => 'sticker.png' }));
vi.mock('../../highlight-share/HighlightBoardThumbnail', () => ({ HighlightBoardThumbnail: () => null }));
vi.mock('../../highlight-share/StickerPreview', () => ({ StickerPreview: () => null }));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../use-who-watches', () => ({ useWhoWatches: () => 'everyone' }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
vi.mock('../use-video-rules', () => ({ useVideoRules: () => ({ ask: () => {}, sheet: null }) }));
vi.mock('../use-reel-link-sheet', () => ({ useReelLinkSheet: () => ({ open: () => {}, sheet: null }) }));
vi.mock('../use-is-hidden', () => ({ useIsHidden: () => phone.isDraft }));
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

import type { ClimbHighlight } from '../../../lib/climb-share-target';
import { players } from '../../video-compare/__tests__/fake-video';
import { openPostVideo } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';
import { resetNative } from './fake-native';

const climb = { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false };
const settled = () => act(async () => {});
const says = (words: string | RegExp) => screen.queryByText(words) !== null;
const NEXT = 'Share it to Instagram on the next screen.';

async function pickVideo(seconds: number, sticker: Partial<ClimbHighlight> | null = {}) {
  openPostVideo({
    target: { climb, difficulty: '6a/V3', isHidden: false, sticker: sticker as ClimbHighlight | null, caption: 'V3' },
    video: { uri: 'try.mov', seconds, width: 1080, height: 1920, bytes: 1 },
    bytes: 1,
    filmedMs: null,
  });
  render(<PostVideoScreen id="draft" onClose={() => {}} />);
  await settled();
}
/** Everything the page says about Instagram, which is also where the Reels words are. */
const onPost = () => screen.queryAllByText(/Instagram|Reels|60 seconds/).map(({ textContent }) => textContent);
async function post() {
  fireEvent.click(screen.getByRole('button', { name: 'Post' }));
  await settled();
}

beforeEach(() => {
  resetNative();
  players.length = 0;
  Object.assign(phone, { canCut: true, hasInstagram: true, opensAlone: true, kept: null, isDraft: false });
});
afterEach(cleanup);

describe('the line under Post', () => {
  it.each([
    ['a video that goes as it is', {}, 19],
    ['the kept part of a long one', {}, 90],
    // Without the cutter Instagram gets all 20 seconds of it, and that is long enough.
    ['two seconds of a longer one, whole', { canCut: false, kept: [0, 2] }, 20],
  ])('promises Instagram for %s, and the next screen has it', async (_what, changes, seconds) => {
    Object.assign(phone, changes);
    await pickVideo(seconds);
    expect(onPost()).toEqual([NEXT]);
    await post();
    expect(screen.getByRole('button', { name: 'Share to Reels' })).toBeTruthy();
  });

  it.each([
    [
      'a long video on an app that can not cut',
      { canCut: false },
      90,
      {},
      'Instagram would get the whole video, and Reels take up to 60 seconds. To share it there too, trim it in your photos first.',
      'Instagram would get the whole video, and Reels take up to 60 seconds.',
    ],
    [
      'two seconds, cut out',
      { kept: [0, 2] },
      20,
      {},
      'Reels need at least 3 seconds.',
      'Reels need at least 3 seconds.',
    ],
    [
      'a spray wall on an app that needs a sticker',
      { opensAlone: false },
      19,
      null,
      'Update Boardsesh to share this one to Reels.',
      'Update Boardsesh to share this one to Reels.',
    ],
    [
      'a phone without Instagram',
      { hasInstagram: false },
      19,
      {},
      null,
      'Instagram isn’t on this phone. Get it to share this as a reel.',
    ],
  ])('says before Post what the next screen says about %s', async (_what, changes, seconds, sticker, line, after) => {
    Object.assign(phone, changes);
    await pickVideo(seconds, sticker);
    expect(onPost()).toEqual(line === null ? [] : [line]);
    await post();
    expect(says(after)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Share to Reels' })).toBeNull();
  });

  it('has no sticker for a climb that turns out to be a draft', async () => {
    Object.assign(phone, { isDraft: true, opensAlone: false });
    await pickVideo(19);
    expect(onPost()).toEqual(['Update Boardsesh to share this one to Reels.']);
  });

  it('promises nothing before it knows what this phone can do', async () => {
    let answer = (_has: boolean) => {};
    phone.hasInstagram = new Promise((resolve) => {
      answer = resolve;
    });
    await pickVideo(19);
    expect(onPost()).toEqual([]);
    await act(async () => answer(true));
    expect(onPost()).toEqual([NEXT]);
  });
});
