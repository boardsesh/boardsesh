// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

// The stories draw the real player with no account, no list and no server.
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const Image = { getSize: (_uri: string, found: () => void) => found() };
  return { ...reactNative, Image };
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
  withRepeat: (value: unknown) => value,
  cancelAnimation: () => {},
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('expo-image', () => ({ Image: () => <i data-testid="picture" /> }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => false }));
vi.mock('../../../lib/announce-queued', () => ({
  announceQueued: () => {
    throw new Error('A story has no news to read out');
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ videoPostActions: {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../AppMenu', async () => (await import('./fake-sheets')).sheets.AppMenu);
vi.mock('../../ChromeIconButton', async () => (await import('./fake-app')).modules.chrome);
vi.mock('../../ClimbListThumbnail', async () => {
  const { useEffect } = await import('react');
  return {
    ClimbListThumbnail: ({ onArtDisplayed }: { onArtDisplayed?: () => void }) => {
      useEffect(() => onArtDisplayed?.(), [onArtDisplayed]);
      return <i data-testid="board" />;
    },
  };
});
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../play-drawer/climbers/FollowClimberButtonView', () => ({
  FollowClimberButtonView: ({ name }: { name: string }) => <button>{`Follow ${name}`}</button>,
}));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('./fake-app')).modules.button);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../PageScrubber', async () => (await import('./fake-app')).modules.scrubber);
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);
vi.mock('../../video-compare/CompareTopBar', async () => (await import('./fake-app')).modules.topBar);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import stories from '../ClimbLaterOnVideo.stories';

const registry = buildStoryRegistry([{ path: 'video-player/ClimbLaterOnVideo.stories.tsx', module: stories }]);
const PLACE = 'Kilter Fullride · Chalk Barn';
const FAILED = "That didn't save. Try again.";

afterEach(cleanup);

it.each([
  ['not-saved', ['Climb later', 'Kilter', 'Compare'], ['See list']],
  ['just-saved', ['Saved', PLACE, 'Saved to Climb laterSee list', 'Compare'], []],
  ['saved', ['Saved', 'Kilter'], ['See list']],
  ['failed', ['Climb later', PLACE, FAILED], ['See list']],
  ['not-removed', ['Saved', 'The climb is still saved. Try again.'], ['See list', FAILED]],
  ['full', ['Climb later', PLACE, 'Your Climb later list is full.', 'See list'], []],
  ['not-saved-alone', ['Climb later'], ['See list']],
  ['just-saved-alone', ['Saved', 'See list'], []],
  ['not-saved-violet', ['Climb later'], ['See list']],
  ['saved-violet', ['Saved'], ['See list']],
  ['in-feed', ['1.2k12CompareClimb later', 'You tried this'], ['See list']],
  ['in-feed-saved', ['1.2k12CompareSaved', 'Saved to Climb laterSee list', 'You tried this'], []],
  ['in-feed-full', ['Your Climb later list is full.', 'See list', 'You tried this'], []],
  ['in-feed-removed', ['Removed from Climb later', 'Save to Climb later', '1.2k12Compare'], ['See list']],
  ['sheet', ['Save to Climb later'], [FAILED]],
  ['sheet-saved', ['Remove from Climb later'], [FAILED]],
  ['sheet-failed', ['Save to Climb later', FAILED], ['Remove from']],
  ['sheet-full', ['Save to Climb later', 'Your list is full. Take some climbs off.'], ['Remove from']],
])('%s is drawn, and says what it should', (key, there, notThere) => {
  const found = registry.find((story) => story.id === `climb-later-on-video--${key}`);
  const onReady = vi.fn();
  const onError = vi.fn();
  render(<>{found?.story.render({ onReady, onError })}</>);
  expect([found?.story.readiness, onReady.mock.calls.length, onError.mock.calls.length]).toEqual(['explicit', 1, 0]);
  const text = document.body.textContent ?? '';
  expect(there.filter((words) => !text.includes(words))).toEqual([]);
  expect(notThere.filter((words) => text.includes(words))).toEqual([]);
});

it('is on the rail by itself where the others are hidden', () => {
  const alone = registry.find(({ id }) => id === 'climb-later-on-video--not-saved-alone');
  render(<>{alone?.story.render({ onReady: () => {}, onError: () => {} })}</>);
  // The others are in ⋯.
  expect(document.body.textContent).toContain('Compare');
  expect(screen.getByTestId('page-words').textContent).not.toMatch(/Compare|Comments|Like/);
});

it('has the board of the climb in every one of them', () => {
  expect(registry).toHaveLength(18);
  for (const { story } of registry) {
    render(<>{story.render({ onReady: () => {}, onError: () => {} })}</>);
    expect(screen.getAllByTestId('board').length).toBeGreaterThan(0);
    cleanup();
  }
});
