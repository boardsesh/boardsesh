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
import stories from '../ReportClimber.stories';

const registry = buildStoryRegistry([{ path: 'user-reports/ReportClimber.stories.tsx', module: stories }]);
const EXPECTED: [string, string][] = [
  ['report-climber--report', 'Also block Morgan'],
  ['report-climber--long-name', 'Samantha Vandenberghe-Kowalczyk won’t know it was you.'],
  ['report-climber--nameless', 'Also block this climber'],
  ['report-climber--already-blocked', 'Morgan won’t know it was you.'],
  ['report-climber--offline', 'Connect to the internet to send your report.'],
  ['report-climber--failed', 'Your report didn’t go through. Try again.'],
  ['report-climber--sent', "Thanks. We'll look into it."],
  ['report-climber--sent-and-blocked', 'Morgan is blocked. Unblock any time in Settings › Privacy.'],
  ['report-climber--block-failed', 'The block didn’t go through.Block Morgan'],
  ['report-climber--block-failed-offline', 'Block MorganNeeds a connection'],
  ['report-climber--blocking-again', "Thanks. We'll look into it.Block Morgan"],
  ['report-climber--gone', "This climber isn't here any more."],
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
