// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { LookedAt, LookProblem } from '../../../lib/share-video/look-at-video';
import type { SharedVideo } from '../../../lib/share-video/shared-video-store';
import type { ClimbChoice } from '../../../lib/which-climb/climb-choices';
import type { ClimbItem } from '../../../lib/which-climb/which-climb-list';
import type { VideoPostTarget } from '../../video-post/video-post-target';
import type { HoldSteps } from '../../which-climb/use-hold-search';
import type { KnownClimbs, WhichClimbList } from '../../which-climb/use-which-climb';
import type { Purpose } from '../share-video-step';

const YES = { canPost: true, postingStopped: false, isAsking: false, isKnown: true };
const { app } = vi.hoisted(() => ({
  app: {
    isAuthenticated: true,
    isOffline: false,
    canCompare: true,
    access: {} as Record<string, boolean>,
    look: null as LookedAt | LookProblem | null,
    list: {} as WhichClimbList,
    asked: [] as { known: KnownClimbs; name: string }[],
    matched: [] as { id: string; filmedMs: number | null; bytes: number }[],
    chosen: [] as { purpose: Purpose; target: VideoPostTarget }[],
    isBusy: false,
    refetched: [] as unknown[],
    dropped: [] as string[],
    walls: [] as UserBoard[],
  },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-router', async () => (await import('./fake-app')).expoRouter);
vi.mock('expo-image', () => ({ Image: () => <img alt="" data-testid="frame" /> }));
vi.mock('@shopify/flash-list', async () => (await import('./fake-app')).controls.FlashList);
vi.mock('@tanstack/react-query', () => {
  const client = { refetchQueries: (query: unknown) => void app.refetched.push(query) };
  return { useQueryClient: () => client };
});
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../which-climb/use-light-targets', () => ({ useLightTargets: () => [] }));
vi.mock('../../../lib/auth-store', () => ({ subscribeAuthCredentialGenerationChanges: () => () => {} }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 7 }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2 hours ago' }));
// A phone build from before Crop.
vi.mock('../../../lib/video-edit/exporter', () => ({ cropTools: () => ({ canCrop: false, canZoom: false }) }));
vi.mock('../../../lib/share-video/look-at-video', () => ({ lookAtVideo: async () => app.look }));
vi.mock('../../../lib/share-video/receive-video', async () => {
  const { forgetSharedVideo } = await import('../../../lib/share-video/shared-video-store');
  return {
    dropSharedVideo: (id: string) => {
      app.dropped.push(id);
      forgetSharedVideo(id);
    },
  };
});
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: app.isAuthenticated }) }));
vi.mock('../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => app.canCompare }));
vi.mock('../../video-post/use-climb-video-access', () => ({ useClimbVideoAccess: () => app.access }));
vi.mock('../../video-post/use-page-top', () => ({ usePageTop: () => 47 }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.isOffline }));
vi.mock('../../which-climb/use-which-climb', () => ({
  useWhichClimb: (known: KnownClimbs, name: string) => {
    app.asked.push({ known, name });
    return app.list;
  },
}));
vi.mock('../../which-climb/use-searched-boards', () => ({
  useSearchedBoards: () => ({ walls: app.walls, knownWalls: app.walls }),
}));
vi.mock('../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: () => {} }));
vi.mock('../HoldsOfSharedVideo', () => ({
  default: ({ looked, draft }: HoldSteps & { looked: LookedAt }) => (
    <p>{`${draft.board.name} over ${looked.video.uri}`}</p>
  ),
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} />
  ),
}));
// What the phone makes of the time is in use-shared-match.test.tsx.
vi.mock('../use-shared-match', () => ({
  useSharedMatch: (id: string, { filmedMs }: LookedAt, bytes: number) => {
    app.matched.push({ id, filmedMs, bytes });
    return { recent: [], logs: new Map(), isMatching: false };
  },
}));
// What becomes of the video after that is in use-chosen-climb.test.tsx.
vi.mock('../use-chosen-climb', () => ({
  useChosenClimb: (_toPlace: unknown, purpose: Purpose) => ({
    choose: (target: VideoPostTarget) => void app.chosen.push({ purpose, target }),
    isBusy: app.isBusy,
    sheet: null,
  }),
}));
vi.mock('../../which-climb/ClimbRow', async () => {
  const { projectOf } = await import('../../../lib/which-climb/which-climb-list');
  return {
    ClimbRow: ({ item, onChoose }: { item: ClimbItem; onChoose: (item: ClimbItem, found: undefined) => void }) => (
      <button onClick={() => onChoose(item, undefined)}>{projectOf(item).climbName}</button>
    ),
  };
});
vi.mock('../../which-climb/AskAngle', () => ({
  canBeUpInOtherWays: () => true,
  AskAngle: ({ project, onChange }: { project: AttemptProject; onChange: (project: AttemptProject) => void }) => (
    <button onClick={() => onChange({ ...project, angle: 25, isMirror: true })}>25°, mirrored</button>
  ),
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock('../../Button', async () => (await import('./fake-app')).controls.Button);
vi.mock('../../EmptyState', async () => (await import('./fake-app')).controls.EmptyState);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock(
  '../../ReadableColumn',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ReadableColumn,
);
vi.mock('../../SearchField', async () => (await import('./fake-app')).controls.SearchField);
vi.mock('../../SectionHeader', async () => (await import('./fake-app')).controls.SectionHeader);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { STORY_ASCENTS } from '../../../dev/fixtures/ascents';
import { STORY_CLIMBS } from '../../../dev/fixtures/climbs';
import { projectOf, suggestedClimbs } from '../../../lib/which-climb/which-climb-list';
import {
  allSharedVideos,
  changeSharedVideo,
  forgetSharedVideo,
  putSharedVideo,
} from '../../../lib/share-video/shared-video-store';
import { videoAccessKey } from '../../../lib/video-post/video-access-key';
import { native, pressBack, resetNative } from '../../video-post/__tests__/fake-native';
import { ShareVideoScreen } from '../ShareVideoScreen';
import { resetFocus, setFocused } from './fake-app';

const FILMED = Date.UTC(2026, 11, 24, 17);
const LOOKED = {
  video: { uri: 'file:///clip.mov', seconds: 24, width: 1080, height: 1920 },
  still: {},
  filmedMs: FILMED,
} as LookedAt;
const [first, second, project] = STORY_ASCENTS;
const closest = (log: AscentFeedItem): ClimbChoice => ({
  project: projectOf({ kind: 'log', key: '', log }),
  kind: 'nearby',
  wallAt: null,
  tickAt: FILMED,
  needsAngle: false,
});
const listOf = (changes: Partial<WhichClimbList> = {}): WhichClimbList => ({
  items: suggestedClimbs([closest(first)], [first, second]),
  state: 'ready',
  hasFailed: false,
  isLoadingMore: false,
  onEndReached: () => {},
  onShowMore: () => {},
  onRetry: () => {},
  ...changes,
});
const READY: SharedVideo['stage'] = { kind: 'ready', uri: 'file:///clip.mov', bytes: 42 };
const onClose = vi.fn();
const onSignIn = vi.fn();

async function open(stage: SharedVideo['stage'] = READY, id = 'one') {
  putSharedVideo({ id, arrivedMs: FILMED, stage, isUnclaimed: false, isOpened: true });
  const view = render(<ShareVideoScreen id={id} onClose={onClose} onSignIn={onSignIn} />);
  await act(async () => {});
  return view;
}
const words = () => document.body.textContent;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const leading = () => screen.getByTestId('sheet-top-bar-leading');

beforeEach(() => {
  Object.assign(app, {
    isAuthenticated: true,
    isOffline: false,
    canCompare: true,
    access: YES,
    look: LOOKED,
    list: listOf(),
    asked: [],
    matched: [],
    chosen: [],
    isBusy: false,
    refetched: [],
    dropped: [],
    walls: [],
  });
  onClose.mockClear();
  onSignIn.mockClear();
  resetNative();
  resetFocus();
});
afterEach(() => {
  cleanup();
  allSharedVideos().forEach(({ id }) => forgetSharedVideo(id));
});

describe('"Which climb?"', () => {
  it('has the video on top, never seen by session replay, and says when it was filmed', async () => {
    await open();
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe('Which climb?');
    expect(screen.getByTestId('masked').contains(screen.getByTestId('frame'))).toBe(true);
    expect(screen.getByLabelText('Your video, Filmed 2 hours ago, 24 seconds')).toBeTruthy();
    expect(app.matched.at(-1)).toEqual({ id: 'one', filmedMs: FILMED, bytes: 42 });
  });

  it('has their board over the video, to find it by its holds', async () => {
    const { GARAGE } = await import('../../which-climb/__tests__/logs-and-boards');
    app.walls = [GARAGE];
    await open();
    press('Find it by its holds');
    expect(await screen.findByText('Garage over file:///clip.mov')).toBeTruthy();
  });

  it('has the closest one above the others, and a tap on it chooses that climb', async () => {
    await open();
    expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([
      'Closest to when it was filmed',
      'More from your logbook',
    ]);
    press(first.climbName);
    expect(app.chosen).toMatchObject([{ purpose: 'post', target: { climb: { uuid: first.climbUuid } } }]);
  });

  it('takes a climb that they only tried', async () => {
    app.list = listOf({ items: suggestedClimbs([closest(project)], [project, second]) });
    await open();
    press(project.climbName);
    expect(app.chosen).toMatchObject([{ purpose: 'post', target: { climb: { uuid: project.climbUuid } } }]);
  });

  it('claims nothing when the file does not say when it was filmed', async () => {
    app.look = { ...LOOKED, filmedMs: null };
    app.list = listOf({ items: suggestedClimbs([], [first, second]) });
    await open();
    expect(words()).not.toContain('ilmed');
    expect(screen.getByRole('heading').textContent).toBe('Your logbook');
  });

  it('searches once they stop typing, and gives the room of the video to what it finds', async () => {
    const board = {
      key: 'garage',
      name: 'Garage',
      config: { boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1', angle: 40 },
    } as const;
    const onShowMore = vi.fn();
    app.list = listOf({
      items: [
        { kind: 'title', key: 'title', title: { of: 'board', board } },
        { kind: 'climb', key: 'climb', climb: STORY_CLIMBS[0], board },
        { kind: 'more', key: 'more', board, isLoading: false },
        { kind: 'more', key: 'logs', board: null, isLoading: false },
      ],
      onShowMore,
    });
    await open();
    fireEvent.change(screen.getByLabelText('Search your boards'), { target: { value: 'slab' } });
    expect(app.asked.at(-1)?.name).toBe('');
    await waitFor(() => expect(app.asked.at(-1)?.name).toBe('slab'));
    expect(screen.queryByTestId('frame')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Garage, 40°');
    press('More from Garage');
    expect(onShowMore).toHaveBeenCalledExactlyOnceWith('garage');
    press('More from your logbook');
    expect(onShowMore).toHaveBeenLastCalledWith(null);
    // The board may have been at another angle that day, so that is asked first.
    press(STORY_CLIMBS[0].name);
    expect([app.chosen, leading().dataset.kind]).toEqual([[], 'back']);
    press('25°, mirrored');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(app.chosen).toMatchObject([
      { target: { climb: { uuid: STORY_CLIMBS[0].uuid, angle: 25, isMirror: true } } },
    ]);
  });

  it.each([
    ['loading', { state: 'loading' as const }, false, null],
    ['nobody logged anything', {}, false, 'Nothing logged yet'],
    ['no signal', { state: 'failed' as const }, true, 'No signal, so your logbook isn’t here'],
    ['no answer', { state: 'failed' as const }, false, 'Your climbs didn’t load'],
    ['nothing to search', { state: 'no-boards' as const }, false, 'Add yours, then share the video again.'],
  ])('is honest about an empty list: %s', async (_why, changes, isOffline, said) => {
    app.isOffline = isOffline;
    app.list = listOf({ items: [], ...changes });
    await open();
    if (said === null) {
      expect(screen.getByLabelText('Getting your climbs')).toBeTruthy();
    } else {
      expect(screen.getByTestId('list').textContent).toContain(said);
    }
  });

  it.each([
    [false, 'ready', 'No climb called “slab” on your boards'],
    [true, 'ready', 'No climb called “slab” on the boards you’ve downloaded'],
    [false, 'no-boards', 'You haven’t added a board yet'],
  ] as const)('says where it looked when it found nothing: offline %s, %s', async (isOffline, state, said) => {
    app.isOffline = isOffline;
    app.list = listOf({ items: [], state });
    await open();
    fireEvent.change(screen.getByLabelText('Search your boards'), { target: { value: 'slab' } });
    await waitFor(() => expect(screen.getByRole('heading').textContent).toBe(said));
  });

  it('takes no second climb while the first one is on its way', async () => {
    app.isBusy = true;
    await open();
    expect(screen.getByTestId('list').parentElement?.dataset.touch).toBe('none');
  });
});

describe('a video that can’t be posted', () => {
  it.each([
    [{ kind: 'failed', problem: 'several' }, 'One video at a time'],
    [{ kind: 'failed', problem: 'too-large' }, 'Trim it in your photos first'],
    [{ kind: 'failed', problem: 'phone-full' }, 'This phone is full'],
    [{ kind: 'failed', problem: 'unreadable' }, 'Share it again, or try another one.'],
    [{ kind: 'failed', problem: 'interrupted' }, 'Your video didn’t come through'],
  ] as const)('says why: %o', async (stage, said) => {
    await open(stage);
    expect(words()).toContain(said);
    expect(leading().dataset.kind).toBe('close');
    fireEvent.click(leading());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('says that a video of 0 seconds has nothing in it', async () => {
    app.look = 'empty';
    await open();
    expect(words()).toContain('It’s 0 seconds long.');
  });

  it('waits while it is copied, and goes on by itself', async () => {
    await open({ kind: 'copying' });
    expect(screen.getByText('Getting your video')).toBeTruthy();
    expect(screen.getByText('A long video can take a minute.')).toBeTruthy();
    act(() => changeSharedVideo('one', { stage: READY }));
    expect(await screen.findByTestId('frame')).toBeTruthy();
  });

  it('asks somebody who is signed out to sign in', async () => {
    app.isAuthenticated = false;
    await open();
    press('Sign in');
    expect(onSignIn).toHaveBeenCalledOnce();
  });

  it('says there is no signal to find out with, or that the server did not answer', async () => {
    app.access = { ...YES, canPost: false, isKnown: false };
    app.isOffline = true;
    await open();
    expect(words()).toContain('Posting needs a signal the first time.');
    cleanup();
    app.isOffline = false;
    await open(READY, 'two');
    expect(words()).toContain('Our server didn’t answer.');
    press('Try again');
    expect(app.refetched).toEqual([{ queryKey: videoAccessKey(7) }]);
  });
});

describe('a video in the wrong shape for a climb', () => {
  it('says so before a climb is picked, and still takes it to Compare tries', async () => {
    app.look = { ...LOOKED, video: { ...LOOKED.video, width: 1920, height: 1080 } };
    await open();
    expect(words()).toContain('Videos need to be full-screen portrait');
    expect(words()).toContain('This one was filmed sideways.');
    expect(words()).not.toContain('You can’t post videos');
    press('Compare tries');
    press(first.climbName);
    expect(app.chosen).toMatchObject([{ purpose: 'compare' }]);
  });
});

describe('somebody who can’t post', () => {
  beforeEach(() => {
    app.access = { ...YES, canPost: false };
  });

  it.each([
    ['Compare tries', 'compare'],
    ['Add a reel link', 'link'],
  ])('can still use it: %s', async (label, purpose) => {
    await open();
    expect(words()).toContain('You can’t post videos yet');
    expect(screen.getByTestId('masked')).toBeTruthy();
    press(label);
    press(first.climbName);
    expect(app.chosen).toMatchObject([{ purpose }]);
  });

  it('goes back a step from the list, with the bar and with Android’s Back', async () => {
    native.os = 'android';
    await open();
    press('Add a reel link');
    expect(leading().dataset.kind).toBe('back');
    fireEvent.click(leading());
    expect(words()).toContain('You can’t post videos yet');
    press('Add a reel link');
    pressBack();
    expect(words()).toContain('You can’t post videos yet');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers no Compare on a phone that has none', async () => {
    app.canCompare = false;
    await open();
    expect(screen.queryByRole('button', { name: 'Compare tries' })).toBeNull();
    expect(words()).not.toContain('Compare tries');
  });

  it('is told so when we stopped them, not that it is for later', async () => {
    app.access = { ...YES, canPost: false, postingStopped: true };
    await open();
    expect(words()).toContain('You can’t post videos');
    expect(words()).not.toContain('yet');
  });
});

describe('how long the video lives', () => {
  it('goes with the screen', async () => {
    const { unmount } = await open();
    unmount();
    expect(app.dropped).toEqual(['one']);
  });

  it('goes when another one takes its place', async () => {
    const { rerender } = await open();
    putSharedVideo({ id: 'two', arrivedMs: FILMED, stage: READY, isUnclaimed: false, isOpened: true });
    rerender(<ShareVideoScreen id="two" onClose={onClose} onSignIn={onSignIn} />);
    await act(async () => {});
    expect(app.dropped).toEqual(['one']);
    expect([onClose.mock.calls, screen.getAllByTestId('frame').length]).toEqual([[], 1]);
  });

  it('stays while the Post screen is on top, and the climb can still be changed after Cancel', async () => {
    await open();
    setFocused(false);
    setFocused(true);
    expect([app.dropped, onClose.mock.calls]).toEqual([[], []]);
    expect(screen.getByTestId('frame')).toBeTruthy();
  });

  it('closes behind the Post screen once it was posted, not before that is gone', async () => {
    await open();
    setFocused(false);
    act(() => changeSharedVideo('one', { stage: { kind: 'used' } }));
    expect([words(), onClose.mock.calls]).toEqual(['', []]);
    setFocused(true);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('never closes whatever is on top of it when the video goes, as after a sign-out', async () => {
    await open();
    setFocused(false);
    act(() => forgetSharedVideo('one'));
    expect(onClose).not.toHaveBeenCalled();
    setFocused(true);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([undefined, 'long-gone'])('closes at once for an address without a video: %s', async (id) => {
    render(<ShareVideoScreen id={id} onClose={onClose} onSignIn={onSignIn} />);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
