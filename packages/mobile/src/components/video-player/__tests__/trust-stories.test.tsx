// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The stories draw the real sheets, the real list and the real queue, with no account and no server.
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return { ...reactNative, RefreshControl: () => null };
});
vi.mock('@shopify/flash-list', async () => (await import('./fake-sheets')).sheets.FlashList);
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => {
    throw new Error('A story asked the server');
  },
}));
vi.mock('../../climb-videos/HostedVideoCard', () => ({ HostedVideoCard: () => <button>watch</button> }));
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock('../../AppMenu', async () => (await import('./fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('./fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('./fake-sheets')).sheets.EmptyState);
vi.mock('../../Icon', () => ({ Icon: () => null }));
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
vi.mock('../../ListRow', async () => (await import('./fake-sheets')).sheets.ListRow);
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('./fake-sheets')).sheets.RadioGroup);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('./fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('./fake-sheets')).sheets.tick);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import blocked from '../../user-blocks/BlockedClimbers.stories';
import queue from '../../video-review/VideoReports.stories';
import trust from '../VideoTrust.stories';

const registry = buildStoryRegistry([
  { path: 'video-player/VideoTrust.stories.tsx', module: trust },
  { path: 'user-blocks/BlockedClimbers.stories.tsx', module: blocked },
  { path: 'video-review/VideoReports.stories.tsx', module: queue },
]);
const shown: string[] = [];

/** What there is to read once it says it is ready. */
function read(id: string): string {
  shown.push(id);
  const found = registry.find((story) => story.id === id);
  const onReady = vi.fn();
  render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
  expect(onReady).toHaveBeenCalledTimes(found?.story.readiness === 'explicit' ? 1 : 0);
  return document.body.textContent;
}

afterEach(cleanup);

describe('the stories of reports and rules', () => {
  it.each([
    ['report', 'Also block Morgan'],
    ['report-failed', 'Your report didn’t go through. Try again.'],
    ['report-offline', 'Connect to the internet to send your report.'],
    ['reported', 'Thanks. You won’t see this video again.'],
    ['reported-and-blocked', 'Morgan is blocked. Unblock any time in Settings › Privacy.'],
    ['block-failed', 'The block didn’t go through.Block Morgan'],
    ['before-you-post', 'Ask everyone you can recognise. For kids, ask a parent.'],
    ['newer-rules', 'The rules changed just now.'],
    ['rules-offline', 'Connect to agree.'],
    ['checking', 'Until then only you can see it.'],
    ['taken-down', 'Ask us to look again'],
    ['appeal-waiting', 'We’re looking at it again.'],
    ['appeal-declined', 'it stays down'],
    ['off-the-wall', 'The owner of the Spraywall removed it.'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-trust--${key}`)).toContain(words));
});

describe('the stories of the blocked climbers', () => {
  it.each([
    ['list', 'Samantha Vandenberghe-Kowalczyk'],
    ['nobody', "You haven't blocked anyone"],
    ['unblocking', 'MorganUnblock'],
    ['failed', "That didn't work. Try again."],
    ['offline', 'Connect to unblock someone.'],
  ])('%s shows "%s"', (key, words) => expect(read(`blocked-climbers--${key}`)).toContain(words));
});

describe('the stories of the queue', () => {
  it.each([
    ['queue', 'I never said yes to this.'],
    ['empty', 'No videos waiting'],
    ['take-down', 'What do we tell Morgan?'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-reports--${key}`)).toContain(words));
});

it('looks at every story in the three files', () => {
  expect([...new Set(shown)].sort()).toEqual(registry.map(({ id }) => id).sort());
  expect(screen.queryByRole('dialog')).toBeNull();
});
