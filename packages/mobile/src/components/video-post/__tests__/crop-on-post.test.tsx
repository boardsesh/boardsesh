// @vitest-environment jsdom
//
// Cropping on the Post screen: from the picked video to the file that goes up. The fingers and the actions are in
// crop-view.test.tsx, and which file may go up is in smaller-copy-crop.test.ts.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutOptions, VideoCutRequest } from '../../../../modules/video-cut/src';
import type { PostJob } from '../../../lib/video-post/post-jobs';
import { addJobs, jobProblem, resetJobs, tryJobAgain } from './fake-jobs';

const { phone } = vi.hoisted(() => ({
  phone: {
    canCrop: true,
    cuts: [] as { request: VideoCutRequest; progress: (done: number) => void; end: (bytes: number | null) => void }[],
    posted: [] as { uri: string; isCut: boolean; edit: object }[],
    pushed: '',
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
  return { ...expoVideo, VideoView: () => <i data-testid="footage" /> };
});
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'draft' }));
vi.mock('expo-router', () => ({
  router: { push: (to: { params: { id: string } }) => (phone.pushed = to.params.id) },
  useIsFocused: () => true,
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../video-compare/pick-videos', () => ({}));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => true,
  isVideoEditAvailable: () => phone.canCrop,
  isVideoOpeningAvailable: () => false,
  cutVideo: (request: VideoCutRequest, { onProgress }: Required<VideoCutOptions>) =>
    new Promise((resolve, reject) => {
      const end = (bytes: number | null) =>
        bytes === null
          ? reject(Object.assign(new Error('ERR_CUT'), { code: 'ERR_CUT' }))
          : resolve({ uri: 'crop.mp4', seconds: 19, width: 1080, height: 1920, bytes });
      phone.cuts.push({ request, progress: onProgress, end });
    }),
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: ({ isHidden }: { isHidden: boolean | null }) => isHidden }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V3' }) }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/connectivity/metered', () => ({ isMeteredNow: async () => true }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: { enabled: true, isPrivate: false } }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 1 } }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    add: (jobs: PostJob[]) => addJobs(jobs),
    post: async (input: (typeof phone.posted)[number]) => {
      phone.posted.push(input);
      return 'one';
    },
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => async () => false }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-board-to-post', async () => (await import('./fake-native')).controls.NoBoard);
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../ArchiveDraft', () => ({
  default: ({ source, children }: { source: unknown; children: (source: unknown) => ReactNode }) => children(source),
}));
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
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

import { defaultEdit, DRAWN_FRAME, type VideoEdit, type VideoLayout } from '@boardsesh/video-edit';
import { becomes, players } from '../../video-compare/__tests__/fake-video';
import { openPostVideo, type VideoDraft } from '../open-post-video';
import { PostStep } from '../PostStep';
import { PostVideoScreen } from '../PostVideoScreen';
import type { LogToPost } from '../use-log-to-post';
import { fingers } from './fake-gestures';
import { pressBack, resetNative } from './fake-native';
import { video } from '../../../lib/video-post/__tests__/approved-send';

const SIDEWAYS = { width: 1920, height: 1080 };
const UPRIGHT = { width: 1080, height: 1920 };
const MIDDLE: VideoLayout = { fit: 'fill', focusX: 0.5, focusY: 0.5 };
const HINT = 'Drag to move, pinch to zoom';

const settled = () => act(async () => {});
const words = () => document.body.textContent ?? '';
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const tap = async (name: string) => {
  fireEvent.click(button(name));
  await settled();
};
/** On to the last page, and Post there. */
const post = async () => {
  await tap('Next');
  await tap('Post');
};
const isCropping = () => words().includes(HINT);
const bar = async (part: 'leading' | 'trailing') => {
  fireEvent.click(screen.getByTestId(`sheet-top-bar-${part}`));
  await settled();
};
/** Where the video is, and the frame around it. */
const picture = () => {
  let box: HTMLElement | null = screen.getByTestId('footage');
  while (box && !box.dataset.style?.includes('"left"')) {
    box = box.parentElement;
  }
  return JSON.parse(box?.dataset.style ?? '{}') as { left: number; top: number; width: number; height: number };
};
/** Moves the video to the left and zooms in on it. */
const cropCloser = () =>
  act(async () => {
    fingers.pan.onBegin({});
    fingers.pan.onUpdate({ translationX: -60, translationY: 0 });
    fingers.pinch.onUpdate({ scale: 1.1 });
    fingers.pinch.onEnd({});
  });

type Clip = { width: number; height: number };
async function open(clip: Clip = SIDEWAYS, archive?: VideoDraft['archive'], bytes = 20_000_000) {
  openPostVideo({
    target: {
      climb: { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false },
      difficulty: '6a/V3',
      isHidden: false,
      sticker: null,
      caption: '',
    },
    video: { uri: 'try.mov', seconds: 19, bytes, ...clip },
    bytes,
    filmedMs: null,
    archive,
  });
  render(<PostVideoScreen id={phone.pushed} onClose={() => {}} />);
  // A saved attempt loads its part of the screen first.
  await act(async () => {
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve));
  });
  becomes('try.mov', 'readyToPlay', 19);
  await settled();
}

beforeEach(() => {
  resetNative();
  resetJobs();
  players.length = 0;
  Object.assign(phone, { canCrop: true, cuts: [], posted: [] });
});
afterEach(cleanup);

describe('a video that was filmed sideways', () => {
  it('is marked, and Next leads to Crop until they had a look there', async () => {
    await open();
    // On the page first, with its middle in the frame. Nothing opens by itself.
    expect([isCropping(), screen.queryByTestId('post-crop-dot') !== null]).toEqual([false, true]);
    expect(button('Crop needed')).toBeTruthy();
    await tap('Next');
    expect(isCropping()).toBe(true);
    // Without Done it is still open.
    await bar('leading');
    expect(button('Crop needed')).toBeTruthy();
    await tap('Next');
    await bar('trailing');
    expect([isCropping(), screen.queryByTestId('post-crop-dot')]).toEqual([false, null]);
    expect(button('Crop')).toBeTruthy();
    await tap('Next');
    expect(button('Post')).toBeTruthy();
    expect(phone.cuts).toEqual([]);
  });

  it('goes up as the part that Crop and the page show', async () => {
    await open();
    await tap('Crop needed');
    await cropCloser();
    const inCrop = picture();
    await bar('trailing');
    const onPost = picture();
    await post();
    const { frame } = phone.cuts[0].request;
    expect(frame).toMatchObject({ ...DRAWN_FRAME, fit: 'fill', focusY: 0.5 });
    expect(frame?.zoom).toBeCloseTo(1.1);
    // The part of the clip that is left of what shows, by each of the three.
    const cutOnTheLeft = (frame?.focusX ?? 0) * (1 - 1 / ((1920 / 1080) * (1920 / 1080) * (frame?.zoom ?? 1)));
    const share = ({ left, width }: { left: number; width: number }) => -left / width;
    expect(share(inCrop)).toBeCloseTo(cutOnTheLeft, 3);
    expect(share(onPost)).toBeCloseTo(cutOnTheLeft, 3);
    expect(cutOnTheLeft).toBeGreaterThan(0.35);
  });

  it('goes up as its middle when that is fine by them', async () => {
    await open();
    await tap('Crop needed');
    await bar('trailing');
    await post();
    expect(phone.cuts[0].request.frame).toEqual({ ...DRAWN_FRAME, ...MIDDLE });
    await act(async () => phone.cuts[0].end(9_000_000));
    expect(phone.posted).toMatchObject([{ uri: 'crop.mp4', isCut: true }]);
    // The server has no use for it: the file is cropped.
    expect(phone.posted[0].edit).not.toHaveProperty('layout');
  });

  it.each([
    ['Cancel', () => bar('leading')],
    ['Android’s Back', () => act(async () => pressBack())],
  ])('%s leaves the crop as it was', async (_what, leave) => {
    await open();
    await tap('Crop needed');
    await cropCloser();
    await bar('trailing');
    const before = picture();
    await tap('Crop');
    act(() => {
      fingers.pan.onBegin({});
      fingers.pan.onUpdate({ translationX: 100, translationY: 0 });
      fingers.pan.onEnd({});
    });
    expect(picture()).not.toEqual(before);
    await leave();
    expect(words()).not.toContain(HINT);
    expect(picture()).toEqual(before);
  });

  it('never goes up uncropped: when the crop fails nothing is posted, and it says so', async () => {
    await open();
    await tap('Next');
    await bar('trailing');
    await post();
    await act(async () => phone.cuts[0].end(null));
    expect(phone.posted).toEqual([]);
    expect(jobProblem()).toBe('We couldn’t crop this video, so nothing was posted. Try again.');
    tryJobAgain();
    await settled();
    await act(async () => phone.cuts[1].end(9_000_000));
    expect(phone.posted).toMatchObject([{ uri: 'crop.mp4' }]);
  });

  it('goes up cropped, also when that file is the larger one', async () => {
    await open();
    await tap('Next');
    await bar('trailing');
    await post();
    await act(async () => phone.cuts[0].end(35_000_000));
    expect(phone.posted).toMatchObject([{ uri: 'crop.mp4', isCut: true }]);
  });

  it('can be moved, and nothing else, when it has no pixels for a zoom', async () => {
    await open({ width: 1280, height: 720 });
    await tap('Next');
    expect(words()).toContain('Drag to move');
    expect(words()).not.toContain(HINT);
    await cropCloser();
    await bar('trailing');
    await post();
    const { frame } = phone.cuts[0].request;
    expect(frame).not.toHaveProperty('zoom');
    expect(frame?.focusX).toBeGreaterThan(0.5);
  });
});

describe('a video that was filmed upright', () => {
  it('needs no crop, and goes up as it is when nobody crops it', async () => {
    await open(UPRIGHT);
    expect(screen.queryByTestId('post-crop-dot')).toBeNull();
    await post();
    expect(phone.cuts).toEqual([]);
    expect(phone.posted).toMatchObject([{ uri: 'try.mov', isCut: false }]);
  });

  it('can be zoomed in on, and then that is what goes up', async () => {
    await open(UPRIGHT);
    await tap('Crop');
    await tap('Zoom in: crop-picture');
    await bar('trailing');
    await post();
    expect(phone.cuts[0].request.frame?.zoom).toBeCloseTo(1.1);
  });

  it('has no Crop when it has no pixels for a zoom', async () => {
    await open({ width: 540, height: 960 });
    expect(screen.queryByRole('button', { name: 'Crop' })).toBeNull();
    await post();
    expect(phone.posted).toMatchObject([{ uri: 'try.mov' }]);
  });
});

describe('a private video', () => {
  it('keeps a new crop as soon as Crop is done, also when it is never posted', async () => {
    const saveCrop = vi.fn();
    await open(SIDEWAYS, {
      owner: 'alex',
      attempt: { ...video('a'), ...SIDEWAYS },
      edit: defaultEdit(19_000),
      current: () => true,
      saveCrop,
      onQueued: () => {},
    });
    await tap('Next');
    await bar('leading');
    expect(saveCrop).not.toHaveBeenCalled();
    await tap('Crop needed');
    await cropCloser();
    await bar('trailing');
    expect(saveCrop.mock.calls).toEqual([[{ focusX: expect.any(Number), focusY: 0.5, zoom: expect.closeTo(1.1) }]]);
    expect(phone.posted).toEqual([]);
  });

  it('has no crop any more once all of it shows again', async () => {
    const saveCrop = vi.fn();
    const layout: VideoLayout = { ...MIDDLE, zoom: 1.02 };
    const edit = { ...defaultEdit(19_000), layout };
    await open(UPRIGHT, {
      owner: 'alex',
      attempt: video('a'),
      edit,
      current: () => true,
      saveCrop,
      onQueued: () => {},
    });
    await tap('Crop');
    await tap('Zoom out: crop-picture');
    await bar('trailing');
    expect(saveCrop.mock.calls).toEqual([[null]]);
    await post();
    // A private video always leaves as a copy, but this one in its own shape.
    expect(phone.cuts[0].request.frame ?? null).toBeNull();
  });

  it('shows the crop it has, and that is what goes up', async () => {
    const layout: VideoLayout = { ...MIDDLE, focusX: 0.3 };
    const edit = { ...defaultEdit(19_000), layout };
    await open(SIDEWAYS, {
      owner: 'alex',
      attempt: { ...video('a'), ...SIDEWAYS, crop: { focusX: 0.3, focusY: 0.5 } },
      edit,
      current: () => true,
      saveCrop: () => {},
      onQueued: () => {},
    });
    expect(screen.queryByTestId('post-crop-dot')).toBeNull();
    await post();
    expect(phone.cuts[0].request.frame).toMatchObject({ fit: 'fill', focusX: 0.3 });
  });
});

describe('one of several sends that has a yes already', () => {
  const back = vi.fn();
  const agreed = vi.fn<(edit: VideoEdit) => void>();
  const other = vi.fn();
  const APPROVED: VideoEdit = { ...defaultEdit(19_000), layout: { ...MIDDLE, focusX: 0.3 } };
  async function revisit(
    approvedEdit: VideoEdit | null = APPROVED,
    edit = approvedEdit ?? defaultEdit(19_000),
    name = 'Floats Your Boat',
  ) {
    const target = {
      climb: { boardName: 'kilter', uuid: 'abc', name, angle: 40, isMirror: false },
      difficulty: '6a/V3',
      isHidden: false,
      sticker: null,
      caption: '',
    };
    const nothing = () => {};
    render(
      <PostStep
        video={{ uri: 'try.mov', seconds: 19, bytes: 1, ...SIDEWAYS }}
        edit={edit}
        approvedEdit={approvedEdit}
        place={{
          target,
          problem: null,
          isSettled: true,
          needsAnswer: false,
          onChange: null,
          log: { pin: nothing } as LogToPost,
        }}
        videoKey="one"
        needsCrop
        menu={{ onLeaveOut: null, onAttempt: null }}
        isPosting={false}
        problem={null}
        onNext={agreed}
        onOther={other}
        onBack={approvedEdit && back}
        onClose={nothing}
      />,
    );
    becomes('try.mov', 'readyToPlay', 19);
    await settled();
  }
  beforeEach(() => {
    agreed.mockClear();
    other.mockClear();
  });

  it.each([
    ['needs its crop the first time', null],
    ['has had its look after that', APPROVED],
  ])('%s', async (_where, approved) => {
    await revisit(approved);
    await tap('Next');
    expect([isCropping(), agreed.mock.calls.length]).toEqual(approved ? [false, 1] : [true, 0]);
  });

  it.each([
    ['closes on the first page', null, 'close', 0],
    ['leads back from the next', APPROVED, 'back', 1],
  ])('has a bar that %s', async (_where, approved, kind, times) => {
    back.mockClear();
    await revisit(approved);
    await tap(kind);
    expect(back).toHaveBeenCalledTimes(times);
  });

  it('is called an unknown climb while its name is not found', async () => {
    await revisit(APPROVED, APPROVED, '');
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe('Unknown Climb');
  });

  it('needs another yes once the crop is another one', async () => {
    await revisit();
    await tap('Crop');
    await cropCloser();
    expect(other).not.toHaveBeenCalled();
    await bar('trailing');
    expect(other).toHaveBeenCalledOnce();
    await tap('Next');
    expect(agreed.mock.lastCall?.[0].layout?.zoom).toBeCloseTo(1.1);
  });

  it.each([
    ['trim', () => tap('swipe down on post-end')],
    [
      'sound',
      async () => {
        fireEvent.click(screen.getByRole('switch', { name: 'Sound' }));
        await settled();
      },
    ],
  ])('needs another yes once the %s is another one', async (_what, change) => {
    await revisit();
    expect(other).not.toHaveBeenCalled();
    await change();
    expect(other).toHaveBeenCalledOnce();
  });

  it('keeps the yes after Cancel, and after Done with nothing changed', async () => {
    await revisit();
    await tap('Crop');
    await cropCloser();
    await bar('leading');
    await tap('Crop');
    await bar('trailing');
    expect(other).not.toHaveBeenCalled();
  });
});
