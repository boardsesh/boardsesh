// @vitest-environment jsdom
//
// Add video on the last page of the player: the real page, host and Post route, with a fake phone and picker.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoDraft } from '../open-post-video';

type Asset = { uri: string; width: number; height: number; duration: number | null; fileSize: number };
type Ended = (event: { data?: { closing?: boolean } }) => void;
const { phone } = vi.hoisted(() => ({
  phone: {
    ids: 0,
    segments: ['video'] as string[],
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
    useSegments: () => phone.segments,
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
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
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

vi.mock('react-native-gesture-handler', () => ({ FlatList: () => null }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => async () => {} }));
vi.mock('../../play-drawer/open-beta-link', () => ({ openBetaLink: async () => true }));
vi.mock('../../play-drawer/BetaVideoCardView', () => ({
  BETA_CARD_WIDTH: 1,
  BetaVideoCardView: () => null,
  detectPlatform: () => null,
}));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../video-compare/CompareText', () => ({
  CompareText: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));
vi.mock('../../video-player/PageTop', () => ({ PageTop: () => null }));
vi.mock('../../video-player/page-layout', () => ({ pageLayout: () => ({ top: 0 }) }));
vi.mock('../../play-drawer/route-player-handoff', () => ({ useReportRoutePlayerBusy: () => {} }));
vi.mock('../use-climb-video-access', () => ({ useClimbVideoAccess: () => ({ canPost: true }) }));
vi.mock('../use-reel-link-sheet', () => ({ useReelLinkSheet: () => ({ open: () => {}, sheet: null, isOpen: false }) }));
vi.mock('../use-video-rules', () => ({
  useVideoRules: () => ({ rulesAccepted: true, ask: () => {}, sheet: null, isOpen: false }),
}));
vi.mock('../video-post-target', () => ({ videoPostTarget: () => target }));
import { ClimbEnd } from '../../video-player/EndPage';
import { VideoPostHost } from '../VideoPostHost';
import { publishRouteOnTop, useSegmentsInSight } from '../../../lib/see-through-screen';
import { useRootOverlaysCoverPlayer } from '../../../hooks/use-root-overlays-cover-player';
import PostVideoRoute from '../../../../app/post-video';
import type { VideoPostTarget } from '../video-post-target';
import { appGoes, native, resetNative } from './fake-native';
import { picker, resetPicker } from './fake-picker';

const MB = 1024 * 1024;
const target = {
  climb: { uuid: 'abc', name: 'Floats Your Boat', boardName: 'kilter', angle: 40, isMirror: false },
  difficulty: '7a/V6',
  isHidden: false,
  sticker: null,
} as VideoPostTarget;
const asset = (uri: string): Asset => ({ uri, width: 1080, height: 1920, duration: 19_000, fileSize: 20 * MB });
const passes = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const screenIsUp = () => act(async () => phone.ended.forEach((listener) => listener({ data: { closing: false } })));
const answer = (...assets: Asset[]) => act(async () => picker.opened.at(-1)?.answer(assets));
const isDrawn = () => screen.queryByTestId('light-bars') !== null;
const posted = (): VideoDraft | null => {
  const page = screen.queryByTestId('post');
  return page && JSON.parse(page.textContent);
};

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
    sizes: { 'good.mov': 20 * MB },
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

type End = ComponentProps<typeof ClimbEnd>;
const end = {
  opened: { climb: {}, board: {}, video: { climb: { name: 'Floats Your Boat' } } },
  from: { kind: 'climb' },
  links: [],
  rest: 'all',
  onTryAgain: () => {},
  isActive: true,
  onPrevious: () => {},
  onClose: () => {},
} as unknown as End;

/** What the rest of the app takes the climber to be looking at, and whether the player gets out of the way. */
const sight = { screen: '', leaves: false };
function Chrome() {
  const [screenInSight = ''] = useSegmentsInSight();
  const leaves = useRootOverlaysCoverPlayer();
  useEffect(() => {
    Object.assign(sight, { screen: screenInSight, leaves });
  }, [screenInSight, leaves]);
  return null;
}
const app = (isPosting: boolean) => (
  <>
    <Chrome />
    <VideoPostHost isPane>
      <ClimbEnd {...end} />
    </VideoPostHost>
    {isPosting ? <PostVideoRoute /> : null}
  </>
);
const goesTo = (route: string) => {
  phone.segments = [route];
  publishRouteOnTop([route]);
};

describe.each(['ios', 'android'] as const)('Add video on the last page of the player, on %s', (os) => {
  const leaves = os === 'android';

  /** Two quick taps on the button, up to the phone's picker on top of a Post screen nobody sees yet. */
  async function adds(rerender: (page: ReactNode) => void) {
    await act(async () => {
      fireEvent.click(screen.getByText('Add video'));
      fireEvent.click(screen.getByText('Add video'));
    });
    goesTo('post-video');
    rerender(app(true));
    await screenIsUp();
    await passes(0);
    expect([sight, isDrawn()]).toEqual([{ screen: 'video', leaves }, false]);
    if (os === 'android') {
      appGoes('background');
      appGoes('active');
    }
    await passes(1_000);
    expect([sight, isDrawn()]).toEqual([{ screen: os === 'ios' ? 'video' : 'post-video', leaves }, true]);
  }

  it('keeps the player in sight, goes back to it once, and works again', async () => {
    native.os = os;
    goesTo('video');
    const { rerender } = render(app(false));
    expect(sight).toEqual({ screen: 'video', leaves });

    await adds(rerender);
    expect([phone.pushed.length, picker.opened.length]).toEqual([1, 1]);
    // Nothing picked.
    await answer();
    await passes(5_000);
    expect([phone.closed, isDrawn(), sight.screen]).toEqual([1, false, 'video']);
    goesTo('video');
    rerender(app(false));
    expect(sight).toEqual({ screen: 'video', leaves });
    phone.ended.clear();

    await adds(rerender);
    expect([phone.pushed.length, picker.opened.length]).toEqual([2, 2]);
    await answer(asset('good.mov'));
    expect([posted()?.video.uri, phone.closed]).toEqual(['good.mov', 1]);
  });
});
