// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import ClimbSheet, { type ClimbSheetLater } from '../ClimbSheet';

const { board, climbs } = STORY_BOARDS.kilter;
const noop = () => {};
const sheet = (later?: ClimbSheetLater | null) => {
  render(
    <ClimbSheet
      climb={climbs[0]}
      board={board}
      name="Left Hand First"
      line="V6 · 40°"
      place="Kilter"
      visible
      isAdded={false}
      later={later}
      onPutOnBoard={null}
      onAddToQueue={noop}
      onOpenClimb={noop}
      onClose={noop}
      onFullyDismissed={noop}
    />,
  );
  return [...screen.getByRole('list').querySelectorAll('button')].map((row) => row.textContent);
};

afterEach(cleanup);

it('has Climb later as its first row, by what a tap on it does', () => {
  const onPress = vi.fn();
  expect(sheet({ isSaved: false, problem: null, onPress })).toEqual([
    'Save to Climb later',
    'Add to queue',
    'Open climb',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Save to Climb later' }));
  expect(onPress).toHaveBeenCalledTimes(1);
  cleanup();
  expect(sheet({ isSaved: true, problem: null, onPress })[0]).toBe('Remove from Climb later');
});

it('has no such row where the climb can not be saved', () => {
  expect(sheet(null)).toEqual(['Add to queue', 'Open climb']);
  cleanup();
  expect(sheet()).toEqual(['Add to queue', 'Open climb']);
});

it('says why it did not save', () => {
  sheet({ isSaved: false, problem: 'No luck.', onPress: noop });
  expect(document.body.textContent).toContain('No luck.');
});
