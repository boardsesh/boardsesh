// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VideoLogSheetProps } from '../../climb-videos/VideoLogSheet';

// The stories draw the real views with no account and no server, as the story app does.
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return { ...reactNative, Image: () => null };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('@shopify/flash-list', async () => (await import('./fake-app')).controls.FlashList);
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../dev/stories/StoryBoard', () => ({
  StoryBoard: function StoryBoard({ onReady }: { onReady: () => void }) {
    useEffect(onReady, [onReady]);
    return null;
  },
}));
vi.mock('../../../dev/stories/use-visible-art-readiness', () => ({
  useVisibleArtReadiness: (_artOf: unknown, onReady: () => void) => ({
    onDisplayed: onReady,
    onViewableItemsChanged: () => {},
  }),
}));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2 hours ago' }));
vi.mock('../../../providers/theme-provider', () => ({
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => null }));
vi.mock('../../SpokenGlyph', () => ({ SpokenGlyph: () => null }));
vi.mock('../../attempts/ClimbHeading', () => ({
  ClimbHeadingView: ({ name, note, picture }: { name: string; note?: string; picture: ReactNode }) => (
    <p>
      {picture}
      {name} {note}
    </p>
  ),
}));
vi.mock('../../which-climb/AskAngle', () => ({
  AskAngleView: ({ project }: { project: { climbName: string } }) => <p>How steep was {project.climbName}?</p>,
}));
// Lining up and marking are in board-over-video.test.tsx.
vi.mock('../../which-climb/holds/BoardOverVideo', () => ({
  BoardOverVideo: ({ step, holds }: { step: string; holds: readonly unknown[] }) => (
    <p>{holds.length > 0 ? `holds to ${step}` : 'no holds'}</p>
  ),
}));
vi.mock('../../which-climb/holds/CornerGuide', () => ({
  CornerGuide: ({ target }: { target: { corner: number } | null }) => <p>corner {target?.corner}</p>,
}));
vi.mock('../../../lib/auth-store', () => ({ captureAuthCredentialGeneration: () => 1 }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../../climb-videos/VideoLogSheet', () => ({
  default: function VideoLogSheet({ note, cameFrom, onPresented }: VideoLogSheetProps) {
    useEffect(onPresented!, [onPresented]);
    return <p>{note ?? cameFrom}</p>;
  },
}));
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../video-post/use-page-top', () => ({ usePageTop: () => 47 }));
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

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import ownLogs from '../../attempts/AttemptLog.stories';
import ownVideos from '../../which-climb/ClimbOfVideos.stories';
import sharedVideos from '../WhichClimb.stories';

const registry = buildStoryRegistry([
  { path: 'share-video/WhichClimb.stories.tsx', module: sharedVideos },
  { path: 'which-climb/ClimbOfVideos.stories.tsx', module: ownVideos },
  { path: 'attempts/AttemptLog.stories.tsx', module: ownLogs },
]);

afterEach(cleanup);

describe('the stories of "Which climb?" and "Which log?"', () => {
  it.each([
    ['which-climb--match', 'Closest to when it was filmed'],
    ['which-climb--no-match', 'Your logbook'],
    ['which-climb--no-boards', 'You haven’t added a board yet'],
    ['which-climb--signed-out', 'Sign in to post your video'],
    ['which-climb--too-large', 'That video is over 4 GB'],
    ['which-climb--cant-post', 'Add a reel link'],
    ['which-climb--sideways', 'This one was filmed sideways.'],
    ['climb-of-videos--suggested', 'Next log'],
    ['climb-of-videos--move', 'Use the previous climb'],
    ['climb-of-videos--search', 'More from Garage Board'],
    ['climb-of-videos--offline', 'Recent climbs'],
    ['climb-of-videos--marked', '5 holds marked'],
    ['climb-of-videos--line-up', 'corner 0'],
    ['climb-of-videos--mark', 'holds to mark'],
    ['climb-of-videos--angle', 'How steep was'],
    ['attempt-log--from-log', 'Only logs at the same angle'],
    ['attempt-log--offline', 'story-try'],
    ['attempt-log--mixed', 'select videos at the same angle'],
  ])('%s shows "%s"', (key, words) => {
    const found = registry.find(({ id }) => id === key);
    const onReady = vi.fn();
    render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady.mock.calls.length > 0).toBe(found?.story.readiness === 'explicit');
  });

  it('covers every story in these files', () => expect(registry).toHaveLength(18));
});
