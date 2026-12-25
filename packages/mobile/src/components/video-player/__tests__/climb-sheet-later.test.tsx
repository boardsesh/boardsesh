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
const bar = vi.hoisted(() => ({ keepsRoom: undefined as boolean | undefined }));
vi.mock('../../SheetTopBar', async () => {
  const { SheetTopBar } = await import('../../../test/sheet-top-bar-stub');
  type BarProps = Parameters<typeof SheetTopBar>[0] & { reserveErrorSlot?: boolean };
  return {
    SheetTopBar: ({ reserveErrorSlot, ...props }: BarProps) => {
      bar.keepsRoom = reserveErrorSlot;
      return SheetTopBar(props);
    },
  };
});
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import german from '@boardsesh/i18n/locales/de/common.json';
import english from '@boardsesh/i18n/locales/en-US/common.json';
import spanish from '@boardsesh/i18n/locales/es/common.json';
import french from '@boardsesh/i18n/locales/fr/common.json';
import italian from '@boardsesh/i18n/locales/it/common.json';
import chinese from '@boardsesh/i18n/locales/zh-CN/common.json';
import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import ClimbSheet, { type ClimbSheetLater } from '../ClimbSheet';

const CATALOGS = { 'en-US': english, es: spanish, fr: french, de: german, it: italian, 'zh-CN': chinese };
const LOCALES = Object.keys(CATALOGS) as (keyof typeof CATALOGS)[];
const { board, climbs } = STORY_BOARDS.kilter;
const noop = () => {};
const sheet = (later: ClimbSheetLater | null) => {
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
});

it('says why it did not save in the bar, which does not scroll, and never moves the rows for it', () => {
  sheet({ isSaved: false, problem: null, onPress: noop });
  expect([screen.queryByTestId('sheet-top-bar-error'), bar.keepsRoom]).toEqual([null, true]);
  cleanup();
  sheet({ isSaved: false, problem: 'No luck.', onPress: noop });
  expect([screen.getByTestId('sheet-top-bar-error').textContent, bar.keepsRoom]).toEqual(['No luck.', true]);
  expect(screen.getAllByText('No luck.')).toHaveLength(1);
  cleanup();
  sheet(null);
  expect(bar.keepsRoom).toBe(false);
});

it.each(LOCALES)('has words for it that fit on that one line of an iPhone SE, in %s', (locale) => {
  const { errors } = CATALOGS[locale].climbLater;
  // 327 points of footnote. A letter takes about 6.3 of them, and a Chinese one all 13.
  const room = locale === 'zh-CN' ? 24 : 46;
  const tooLong = [errors.failed, errors.notRemoved, errors.fullShort].filter((words) => words.length > room);
  expect(tooLong).toEqual([]);
});
