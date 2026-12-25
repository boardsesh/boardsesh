// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('../../share-beta/ShareBetaAscentRowView', () => ({
  ShareBetaAscentRowView: ({ ascent, thumbnail }: { ascent: { climbName: string }; thumbnail: ReactNode }) => (
    <button>
      {thumbnail}
      {ascent.climbName}
    </button>
  ),
}));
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
import module from '../WhichClimb.stories';

const registry = buildStoryRegistry([{ path: 'share-video/WhichClimb.stories.tsx', module }]);

afterEach(cleanup);

describe('the stories of "Which climb?"', () => {
  it.each([
    ['match', 'Closest to when it was filmed'],
    ['no-match', 'Your logbook'],
    ['no-boards', 'You haven’t added a board yet'],
    ['signed-out', 'Sign in to post your video'],
    ['too-large', 'That video is over 4 GB'],
    ['cant-post', 'Add a reel link'],
    ['sideways', 'This one was filmed sideways.'],
  ])('%s shows "%s"', (key, words) => {
    const found = registry.find(({ id }) => id === `which-climb--${key}`);
    const onReady = vi.fn();
    render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady.mock.calls.length > 0).toBe(found?.story.readiness === 'explicit');
  });

  it('covers every story in the file', () => expect(registry).toHaveLength(7));
});
