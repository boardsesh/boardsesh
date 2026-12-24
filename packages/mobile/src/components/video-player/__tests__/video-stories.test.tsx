// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The stories draw the real cards and the real player with no account, no queue and no server.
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
vi.mock('react-native-svg', () => ({ default: () => <i data-testid="ring" />, Circle: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('expo-image', () => ({ Image: () => <i data-testid="picture" /> }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../lib/announce-queued', () => ({
  announceQueued: () => {
    throw new Error('A story has no news to read out');
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => [], videoPostActions: {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => null }));
vi.mock('../../play-drawer/BetaVideoCard', () => ({ BetaVideoCard: () => null }));
vi.mock('../../you/ProfileBetaShelfView', () => ({
  ProfileBetaShelfView: ({
    items,
    renderItem,
  }: {
    items: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
  }) => items.map((item, index) => <div key={index}>{renderItem({ item })}</div>),
}));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('./fake-app')).modules.button);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../TextAction', () => ({ TextAction: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock('../../video-compare/CompareScrubber', async () => (await import('./fake-app')).modules.scrubber);
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);
vi.mock('../../video-compare/CompareTopBar', async () => (await import('./fake-app')).modules.topBar);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import cards from '../../climb-videos/VideoCards.stories';
import player from '../VideoScreen.stories';

const registry = buildStoryRegistry([
  { path: 'climb-videos/VideoCards.stories.tsx', module: cards },
  { path: 'video-player/VideoScreen.stories.tsx', module: player },
]);
const shown: string[] = [];

/** What there is to read once it says it is ready. */
function read(id: string): string {
  shown.push(id);
  const found = registry.find((story) => story.id === id);
  const onReady = vi.fn();
  const onError = vi.fn();
  render(<>{found?.story.render({ onReady, onError })}</>);
  expect([found?.story.readiness, onReady.mock.calls.length, onError.mock.calls.length]).toEqual(['explicit', 1, 0]);
  return document.body.textContent;
}

afterEach(cleanup);

describe('the stories of the video cards', () => {
  it.each([
    ['visitor', '50°1:11Morgan'],
    ['no-picture', '0:24Morgan'],
    ['getting', 'Getting your video from Photos'],
    ['queued', 'Yours is next up.'],
    ['posting', 'Posting yours, 43%'],
    ['paused', 'Paused'],
    ['no-signal', 'Waiting for signal.'],
    ['wifi', 'Post now'],
    ['mobile-data', 'of mobile data?Post now'],
    ['almost-live', 'Almost live. You can close Boardsesh.'],
    ['elsewhere', 'Yours is on its way.'],
    ['live', '0:24You'],
    ['failed', 'Yours didn’t post.Try again'],
    ['too-long', 'Yours didn’t post.See why'],
    ['deleted', 'Yours was deleted.Remove this video'],
    ['hidden', 'Yours is hidden while we check it.See why'],
    ['taken-down', 'Yours was taken down.See why'],
    ['shelf', 'Left Hand First'],
    ['grid', 'Posting, 43%'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-cards--${key}`)).toContain(words));
});

describe('the stories of the player', () => {
  it.each([
    ['paused', 'Report videoBlock Morgan'],
    ['loading', '0 of 24'],
    ['error', 'The video didn’t load.Try again'],
    ['expired', '7 of 24'],
    ['gone', 'This video isn’t available any more.'],
    ['getting', 'Getting the video'],
    ['yours', 'Delete'],
    ['posting', '43%'],
    ['failed', 'Try again'],
    ['hidden', 'This video is hidden while we check a report.See why'],
    ['taken-down', 'This video was taken down.See why'],
    ['needs-rules', 'Read the rules for videos first.See the rules'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-screen--${key}`)).toContain(words));

  it('spin while there is something on its way, and only then', () => {
    const spins = (key: string) => {
      read(`video-screen--${key}`);
      const count = screen.queryAllByLabelText('Getting the video ready').length;
      cleanup();
      return count;
    };
    expect(['paused', 'loading', 'expired', 'error', 'gone'].map(spins)).toEqual([0, 1, 1, 0, 0]);
  });
});

it('looks at every story in the two files', () => {
  expect([...new Set(shown)].sort()).toEqual(registry.map(({ id }) => id).sort());
});
