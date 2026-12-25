// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

// The stories draw the real sheet, with no account and no server.
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({ useUnsavedSheetGuard: () => ({}) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.tick);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import stories from '../ReportLink.stories';

const registry = buildStoryRegistry([{ path: 'link-reports/ReportLink.stories.tsx', module: stories }]);
const EXPECTED: [string, string][] = [
  ['report-link--report', '@kaiclimbs’s video on Left Hand First'],
  ['report-link--tiktok', 'On TikTok it stays up either way.'],
  [
    'report-link--long-names',
    '@samantha.vandenberghe.kowalczyk’s video on The one with the really bad left hand crimp',
  ],
  ['report-link--nameless', "Left Hand FirstWhat's wrong?"],
  ['report-link--offline', 'Connect to the internet to send your report.'],
  ['report-link--sending', 'Spam or ads'],
  ['report-link--failed', 'Your report didn’t go through. Try again.'],
  ['report-link--too-many', 'That’s a lot of reports at once. Try again later.'],
  ['report-link--sent', 'Thanks. You won’t see this link again.'],
  ['report-link--gone', 'This link is already gone.'],
];

afterEach(cleanup);

it.each(EXPECTED)('%s shows "%s"', (id, words) => {
  const found = registry.find((story) => story.id === id);
  const onReady = vi.fn();
  render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
  expect(document.body.textContent).toContain(words);
  expect(onReady).toHaveBeenCalledTimes(1);
});

it('looks at every story', () => {
  expect(registry.map(({ id }) => id).sort()).toEqual(EXPECTED.map(([id]) => id).sort());
});
