// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { app, resetApp } from './fake-app';
import { lose, resetSaves, saves } from './fake-climb-later';
import './player-harness';

// The page with the real sheet of the climb on it, from the video down to the row.
vi.mock('../../../lib/boards/climb-render-board', () => ({ resolveClimbRenderBoard: () => null }));
vi.mock('../../../lib/climb-to-queue-item', () => ({ climbToQueueItem: () => ({}) }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: () => {} }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ boardConfig: null }) }));
vi.mock('../../../providers/queue-provider', () => ({ useQueueActions: () => ({}) }));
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

import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';

const { board, climbs } = STORY_BOARDS.kilter;
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await act(async () => await vi.dynamicImportSettled());
};

beforeEach(() => {
  resetApp();
  resetNative();
  resetSaves();
});
afterEach(cleanup);

it.each([
  ['ios', "That didn't save. Try again."],
  // The bar of the sheet is read out by Android itself.
  ['android', 'Saved to Climb later'],
] as const)('saves the climb of their own video from its sheet, and says there why not, on %s', async (os, said) => {
  native.os = os;
  // The harness has a stand-in for the sheet, and for the climb it shows.
  vi.doUnmock('../use-climb-sheet');
  vi.doMock('../use-video-climb', () => {
    const known = { climb: climbs[0], board };
    return { useVideoClimb: () => known };
  });
  vi.doMock('expo-router', () => ({
    router: { push: () => {} },
    useRouter: () => ({ push: () => {} }),
    useIsFocused: () => app.focused,
  }));
  const { VideoScreen } = await import('../VideoScreen');
  openVideo({ video: shownRow(myRow()) });
  render(<VideoScreen id="video-1" onClose={() => {}} />);
  await act(async () => {});
  expect(screen.queryByRole('button', { name: 'Climb later' })).toBeNull();

  await press('Floats Your Boat, V3 · 40°');
  await press('Save to Climb later');
  expect(saves.taps.map(({ action, climb }) => [action, climb.climbUuid])).toEqual([['added', 'climb-1']]);
  expect(screen.getByRole('button', { name: 'Remove from Climb later' })).toBeTruthy();
  lose('failed');
  expect(screen.getByTestId('sheet-top-bar-error').textContent).toBe("That didn't save. Try again.");
  expect(native.said.at(-1)).toBe(said);
  expect(screen.getByRole('button', { name: 'Save to Climb later' })).toBeTruthy();
});
