import type { ComponentProps, ReactNode } from 'react';
import { vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import type { InstagramScreenProps } from '../../video-editor/InstagramScreen';
import { app } from './fake-app';

// The player with a video in it, and everything around it as a stand-in. Import this before anything of the
// app: it is what puts the stand-ins in place.

vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  FlatList: (await import('./fake-list')).List,
}));
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('expo-video', async () => ({
  ...(await import('../../video-compare/__tests__/fake-video')).expoVideo,
  VideoView: ({ onFirstFrameRender }: { onFirstFrameRender?: () => void }) => (
    <i data-testid="frames" onScroll={onFirstFrameRender} />
  ),
}));
vi.mock('expo-image', () => ({
  Image: ({ blurRadius }: { blurRadius?: number }) => <img alt="" data-testid={blurRadius ? 'behind' : 'still'} />,
}));
vi.mock('expo-linear-gradient', async () => {
  const { Box } = await import('../../video-post/__tests__/fake-native');
  return { LinearGradient: ({ style }: { style: Record<string, unknown>[] }) => <Box testID="fade" style={style} /> };
});
vi.mock('expo-router', () => ({
  router: {
    push: (to: unknown) => void app.pushed.push(to),
    replace: (to: unknown) => void app.replaced.push(to),
    dismissTo: (to: unknown) => void app.dismissedTo.push(to),
  },
  useIsFocused: () => app.focused,
}));
vi.mock('expo-sharing', () => ({ shareAsync: async (uri: string) => void app.shared.push(uri) }));
vi.mock('posthog-react-native', async () => {
  const { Box } = await import('../../video-post/__tests__/fake-native');
  return {
    PostHogMaskView: ({ children, style }: Pick<ComponentProps<typeof Box>, 'children' | 'style'>) => (
      <Box testID="masked" style={style}>
        {children}
      </Box>
    ),
  };
});
vi.mock('@tanstack/react-query', () => {
  const client = {
    invalidateQueries: async ({ queryKey }: { queryKey: string[] }) => void app.refreshed.push(queryKey[0]),
  };
  return { useQueryClient: () => client };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => app.reduceMotion }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => app.screenReader }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../../hooks/use-short-share-link', () => ({
  useShortShareLink: () => async (link: object, shorten?: boolean) =>
    void app.shared.push(shorten === false ? { ...link, isShortened: false } : link),
}));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return app.hasVideoPlayer;
  },
}));
vi.mock('../../../hooks/use-climb-later', async () => (await import('./fake-climb-later')).climbLater);
vi.mock('../../../hooks/use-climb-later-saves', async () => (await import('./fake-climb-later')).status);
vi.mock('../../../lib/auth-store', async () => (await import('./fake-app')).modules.authStore);
vi.mock('../../../lib/climb-share-link', () => ({
  climbShareLink: (climb: Climb, board: { angle: number }) => ({
    isPublic: !climb.is_draft,
    url: `https://www/${climb.uuid}/${board.angle}`,
  }),
}));
vi.mock('../../../lib/analytics', async () => (await import('./fake-app')).modules.analytics);
vi.mock('../../../lib/consent-state', async () => (await import('./fake-app')).modules.consent);
vi.mock('../../../lib/connectivity/metered', async () => (await import('./fake-app')).modules.metered);
vi.mock('../../../lib/connectivity/connectivity-store', async () => (await import('./fake-app')).modules.connectivity);
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks', async () => (await import('./fake-app')).modules.hooks);
vi.mock('../../../lib/haptics', async () => (await import('./fake-app')).modules.haptics);
vi.mock('../../../lib/video-post/climb-video-requests', async () => (await import('./fake-app')).modules.requests);
vi.mock('../../../lib/video-post/use-video-posts', async () => (await import('./fake-app')).modules.posts);
vi.mock('../../../lib/video-watches/video-watches', async () => (await import('./fake-app')).modules.watches);
vi.mock('../../../providers/auth-provider', async () => (await import('./fake-app')).modules.auth);
vi.mock('../../../providers/dialog-provider', async () => (await import('./fake-app')).modules.dialogs);
vi.mock('../../../providers/party-profile-provider', async () => (await import('./fake-app')).modules.me);
vi.mock('../../climb-videos/use-get-video', async () => (await import('./fake-app')).modules.getVideo);
vi.mock('../../climb-videos/use-hosted-on-climb', async () => (await import('./fake-app')).modules.hosted);
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => app.still }));
vi.mock('../../create-climb/use-player-dismiss-and-wait', () => ({
  usePlayerDismissAndWait: () => async () => ({ status: app.dismissed }),
}));
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);
vi.mock('../../video-compare/CompareTopBar', async () => (await import('./fake-app')).modules.topBar);
vi.mock('../../AppMenu', async () => (await import('./fake-sheets')).sheets.AppMenu);
vi.mock('../../ChromeIconButton', async () => (await import('./fake-app')).modules.chrome);
vi.mock('../../climb-videos/use-beta-videos', async () => (await import('./fake-app')).modules.betaVideos);
vi.mock('../../climb-videos/use-hosted-of-climber', async () => (await import('./fake-app')).modules.hostedOfClimber);
vi.mock('../../../lib/graphql/hooks/use-session-page', () => import('./fake-session'));
vi.mock('../../link-reports/LinkReportHost', async () => (await import('./fake-app')).modules.linkReports);
vi.mock('../../play-drawer/open-beta-link', async () => (await import('./fake-app')).modules.openLink);
vi.mock('../../play-drawer/BetaVideoCardView', async () => (await import('./fake-app')).modules.linkCard);
vi.mock('../../comments/use-write-comment', () => {
  const idle = { closeRules: () => {}, sheet: null };
  return { useWriteComment: () => idle };
});
vi.mock('../../video-comments/CommentsPanel', async () => (await import('./fake-app')).modules.comments);
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ commentsOpen: app.commentsOpen, canPost: app.canPost, canWatch: app.canWatch }),
}));
vi.mock('../../video-post/VideoPostHost', async () => (await import('./fake-app')).modules.postHost);
vi.mock('../../video-post/video-post-target', () => ({
  videoPostTarget: ({ uuid, difficulty }: Climb) => `${uuid} at ${difficulty}, from the climb`,
  targetWithoutClimb: ({ uuid }: { uuid: string }) => `${uuid}, from a profile`,
}));
vi.mock('../../Avatar', () => ({
  Avatar: ({ name, uri }: { name: string | null; uri: string | null }) => (
    <i data-testid="face" title={`${name} ${uri}`} />
  ),
}));
vi.mock('../../Button', async () => (await import('./fake-app')).modules.button);
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, actions }: { title: string; actions?: ReactNode }) => (
    <section aria-label={title}>{actions}</section>
  ),
}));
vi.mock('../../TextAction', async () => (await import('./fake-app')).modules.textAction);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../FollowOnVideo', () => ({ FollowOnVideo: () => <button>Follow</button> }));
vi.mock('../PageScrubber', async () => (await import('./fake-app')).modules.scrubber);
vi.mock('../RailClimb', async () => (await import('./fake-app')).modules.climb.RailClimb);
vi.mock('../use-video-climb', async () => (await import('./fake-app')).modules.climb.lookup);
vi.mock('../use-open-climb', async () => (await import('./fake-app')).modules.climb.open);
vi.mock('../use-open-climb-later-list', async () => (await import('./fake-climb-later')).list);
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: (uri: string) => app.kept.get(uri) ?? null },
}));
vi.mock('../../video-editor/InstagramScreen', async () => {
  const { useVideoPlayer } = await import('expo-video');
  function Screen({ source, onClose }: InstagramScreenProps) {
    app.instagram = source;
    // The real one shows the video too.
    useVideoPlayer(source.uri, () => {});
    return (
      <>
        <button onClick={source.onOpened}>Instagram opens</button>
        <button onClick={onClose}>Back</button>
      </>
    );
  }
  return { default: Screen };
});
vi.mock('../use-change-board', async () => (await import('./fake-app')).modules.changeBoard);
vi.mock('../use-change-log', async () => (await import('./fake-app')).modules.changeLog);
vi.mock('../use-video-trust', async () => (await import('./fake-app')).modules.trust);
vi.mock('../use-compare-video', () => ({
  useCompareVideo: () => ({ isOffered: app.compare !== null, start: app.compare, isGetting: false, cancel: () => {} }),
}));
