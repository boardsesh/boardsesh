// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

// The stories draw the real queue, with no account and no server.
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return { ...reactNative, RefreshControl: () => null };
});
vi.mock('posthog-react-native', () => ({ PostHogMaskView: 'div' }));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ({ isBlocked: false }) }));
vi.mock('../../../lib/graphql/hooks/use-is-admin', () => ({ useIsAdmin: () => ({}) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <p>spins</p> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason }: { reason: string }) => <p>{`placard: ${reason}`}</p>,
}));

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import queue from '../GymNoticeReview.stories';

const registry = buildStoryRegistry([{ path: 'gym-notice-review/GymNoticeReview.stories.tsx', module: queue }]);
const EXPECTED: [string, string][] = [
  ['gym-notice-review--queue', 'Posted by Deleted account'],
  ['gym-notice-review--many', 'In the first 50 reports'],
  ['gym-notice-review--empty', 'No notices waiting'],
  ['gym-notice-review--loading', 'spins'],
  ['gym-notice-review--no-signal', 'placard: offline'],
  ['gym-notice-review--admins-only', 'Only admins can see this.'],
];

afterEach(cleanup);

it.each(EXPECTED)('%s shows "%s"', (id, words) => {
  const found = registry.find((story) => story.id === id);
  const onReady = vi.fn();
  render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
  expect(document.body.textContent).toContain(words);
  expect(onReady).toHaveBeenCalledTimes(found?.story.readiness === 'explicit' ? 1 : 0);
});

it('looks at every story', () => {
  expect(registry.map(({ id }) => id).sort()).toEqual(EXPECTED.map(([id]) => id).sort());
});
