// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

// The stories draw the real queue and the real sheet, with no account and no server.
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return { ...reactNative, RefreshControl: () => null };
});
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: () => null }));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({ useUnsavedSheetGuard: () => ({}) }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://api.test', WEB_BASE_URL: 'https://www.test' }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import queue from '../LinkReports.stories';

const registry = buildStoryRegistry([{ path: 'link-review/LinkReports.stories.tsx', module: queue }]);
const EXPECTED: [string, string][] = [
  ['link-reports--queue', 'From the board’s own list or a deleted account'],
  ['link-reports--empty', 'No links waiting'],
  ['link-reports--take-off', 'It comes off every climb and stays off.'],
  ['link-reports--take-off-this-climb', 'It comes off this climb only.'],
  ['link-reports--take-off-failed', 'That didn’t save. Try again.'],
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
