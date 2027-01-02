import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';

// The player with everything about reports, blocks and take-downs on it, for the tests of those. Import this
// before anything of the app: it is what puts the stand-ins in place.

vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  FlatList: (await import('./fake-list')).List,
}));
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('expo-router', () => ({
  router: { push: () => {} },
  useIsFocused: () => true,
  useNavigation: () => ({
    addListener: (_event: string, arrived: (event: object) => void) => {
      transition.end = () => arrived({ data: { closing: false } });
      if (!transition.isHeld) {
        transition.end();
      }
      return () => {};
    },
  }),
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../link-reports/LinkReportHost', async () => (await import('./fake-app')).modules.linkReports);
vi.mock('../../play-drawer/open-beta-link', async () => (await import('./fake-app')).modules.openLink);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V3' }) }));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../../lib/auth-store', async () => (await import('./fake-app')).modules.authStore);
vi.mock('../../../lib/analytics', async () => (await import('./fake-app')).modules.analytics);
vi.mock('../../../lib/consent-state', async () => (await import('./fake-app')).modules.consent);
vi.mock('../../../lib/connectivity/metered', async () => (await import('./fake-app')).modules.metered);
vi.mock('../../../lib/connectivity/connectivity-store', async () => (await import('./fake-app')).modules.connectivity);
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (error: unknown) => {
    app.done.push('told Sentry');
    app.toldSentry.push(error);
  },
}));
vi.mock('../../../lib/graphql/hooks', async () => (await import('./fake-app')).modules.hooks);
vi.mock('../../../lib/spray/use-spray-wall-archive', async () => (await import('./fake-app')).modules.walls);
vi.mock('../../../lib/user-blocks/user-block-requests', async () => (await import('./fake-app')).modules.blockRequests);
vi.mock('../../../lib/video-post/climb-video-requests', async () => (await import('./fake-app')).modules.requests);
vi.mock(
  '../../../lib/video-post/climb-video-report-requests',
  async () => (await import('./fake-app')).modules.reportRequests,
);
vi.mock('../../../lib/user-reports/climber-report-requests', () => ({
  reportClimber: async (...asked: unknown[]) => {
    app.sent.push(['reportClimber', ...asked]);
    return viewer.reportsClimber();
  },
}));
vi.mock('../../../lib/video-post/use-video-posts', async () => (await import('./fake-app')).modules.posts);
vi.mock('../../../lib/video-watches/video-watches', async () => (await import('./fake-app')).modules.watches);
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: viewer.isSignedIn }) }));
// Every video here is opened from a card. A link with nothing in memory has a test of its own (cold-open).
vi.mock('../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../VideoUnavailable', () => ({ VideoUnavailable: () => null }));
vi.mock('../../../providers/dialog-provider', async () => (await import('./fake-app')).modules.dialogs);
vi.mock('../../../providers/party-profile-provider', async () => (await import('./fake-app')).modules.me);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../climb-videos/use-get-video', async () => (await import('./fake-app')).modules.getVideo);
vi.mock('../../climb-videos/use-hosted-on-climb', async () => (await import('./fake-app')).modules.hosted);
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => null }));
vi.mock('../../create-climb/use-player-dismiss-and-wait', () => ({
  usePlayerDismissAndWait: () => async () => ({ status: app.dismissed }),
}));
vi.mock('../../climb-videos/use-beta-videos', async () => (await import('./fake-app')).modules.betaVideos);
vi.mock('../../climb-videos/use-hosted-of-climber', async () => (await import('./fake-app')).modules.hostedOfClimber);
vi.mock('../../../lib/graphql/hooks/use-session-page', () => import('./fake-session'));
vi.mock('../EndPage', () => ({ ClimbEnd: () => null, ClimberEnd: () => null }));
vi.mock('../../video-comments/use-video-comments', () => ({ useVideoComments: () => ({ button: null, open: null }) }));
vi.mock('../FeedVideos', () => ({ FeedVideos: () => null }));
vi.mock('../../video-post/VideoPostHost', async () => (await import('./fake-app')).modules.postHost);
vi.mock('../../video-post/use-video-rules', () => ({
  useVideoRules: () => ({ rulesAccepted: true, ask: () => {}, sheet: null, isOpen: false }),
}));
vi.mock('../../video-post/video-post-target', () => ({ videoPostTarget: () => null, targetWithoutClimb: () => null }));
vi.mock('../../video-compare/ComparePage', async () => {
  const { CompareTopBar } = (await import('./fake-app')).modules.topBar;
  return {
    CompareGetting: ({ words, ...bar }: { words: string } & Parameters<typeof CompareTopBar>[0]) => (
      <>
        <CompareTopBar {...bar} menu={[]} />
        {words}
      </>
    ),
  };
});
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h4>{title}</h4> }));
vi.mock('../../Button', async () => (await import('./fake-sheets')).sheets.Button);
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('./fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('./fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('./fake-sheets')).sheets.tick);
vi.mock('../use-video-on-instagram', () => ({
  useVideoOnInstagram: () => ({ share: () => {}, page: null, hasOpened: false }),
}));
vi.mock('../use-change-log', async () => (await import('./fake-app')).modules.changeLog);
vi.mock('../VideoPage', async () => (await import('./fake-app')).modules.page);
vi.mock('../VideoNames', () => ({
  VideoNames: ({ place, line, note, action }: Words & { action: { title: string; onPress: () => void } | null }) => (
    <>
      <p data-testid="whose">{[line ?? place, note].filter(Boolean).join(' / ')}</p>
      {action ? <button onClick={action.onPress}>{action.title}</button> : null}
    </>
  ),
}));
vi.mock('../FollowOnVideo', () => ({ FollowOnVideo: () => null }));
vi.mock('../VideoRail', () => ({ VideoRail: () => null }));
vi.mock('../RailClimb', () => ({ RailClimb: () => null }));
vi.mock('../use-video-climb', async () => (await import('./fake-app')).modules.climb.lookup);
vi.mock('../use-open-climb', async () => (await import('./fake-app')).modules.climb.open);
vi.mock('../use-climb-later-on-video', () => ({
  useClimbLaterOnVideo: () => ({ button: null, line: null }),
}));
vi.mock('../use-open-climb-later-list', async () => (await import('./fake-climb-later')).list);
vi.mock('../use-compare-video', () => ({ useCompareVideo: () => ({ start: null, isGetting: false }) }));
vi.mock('../use-share-video', () => ({ useShareVideoLink: () => null, saveVideo: async () => {} }));

import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import { climbVideosKey } from '../../../lib/climb-videos/video-lists';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

type Words = Partial<Record<'place' | 'line' | 'note', string | null>>;
/** How the page comes in: at once, or only when a test that holds it calls `end`. */
export const transition = { isHeld: false, end: () => {} };
/** Whoever watches, and how a report of theirs about the climber ends. */
const signedIn = () => ({ isSignedIn: true, reportsClimber: async (): Promise<unknown> => true });
export const viewer = signedIn();
export const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
export const climb = { uuid: 'climb-1', name: 'Floats Your Boat' } as Climb;
const LIST = climbVideosKey(1, 'kilter', 'climb-1');
export const closed = vi.fn();
let client = new QueryClient();

export const refused = (code: string) => async () => {
  const errors = [{ message: 'no', extensions: { code } }];
  throw Object.assign(new Error('no'), { response: { status: 200, errors } });
};
/** A request that is on its way until the test lets it end. */
export function held() {
  let end = (_result: Promise<unknown>) => {};
  const wait = () => new Promise<unknown>((resolve) => (end = resolve));
  return { wait, end: (result: Promise<unknown> = Promise.resolve(true)) => act(async () => end(result)) };
}
export const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    // React Query hands over its answers in a timer.
    await new Promise((resolve) => setTimeout(resolve));
  });
export const tap = async (name: string, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
export const text = () => document.body.textContent ?? '';
export const menu = () => screen.getAllByRole('button').map((each) => each.textContent);
/** Their page has room for the video, whether or not it plays. */
export const isWatching = () => screen.queryByTestId('stage') !== null;
/** The video itself is there, and not a still under a sheet. */
export const isPlaying = () => screen.queryByTestId('stage')?.hasAttribute('data-plays') === true;
/** The list on the climb was marked as old, so it is asked for again. */
export const isListOld = () => client.getQueryState(LIST)?.isInvalidated;
export const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

export async function open(video: ShownVideo, from: Partial<VideoToWatch> = { climb, board }) {
  openVideo({ video, ...from });
  // Another way to close each time, or React would leave the page as it is.
  const page = () => (
    <QueryClientProvider client={client}>
      <VideoScreen id="video-1" onClose={() => closed()} />
    </QueryClientProvider>
  );
  const view = render(page());
  await settled();
  const again = async () => {
    view.rerender(page());
    await settled();
  };
  return { ...view, again };
}

beforeEach(() => {
  resetApp();
  goneVideos.clear();
  transition.isHeld = false;
  Object.assign(viewer, signedIn());
  closed.mockClear();
  client = new QueryClient();
  client.setQueryData(LIST, []);
  app.links = async () => ({ hlsUrl: 'https://videos/one.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);
