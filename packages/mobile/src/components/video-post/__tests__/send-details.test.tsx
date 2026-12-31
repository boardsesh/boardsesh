// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../NewLogForm', () => ({ NewLogStatus: () => null, NewLogTries: () => null }));
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../../climb-videos/BoardOptions', () => ({
  BoardOptions: ({ boards, onPick }: { boards: readonly { uuid: string }[]; onPick: (uuid: string) => void }) =>
    boards.map(({ uuid }) => (
      <button key={uuid} onClick={() => onPick(uuid)}>
        {uuid}
      </button>
    )),
}));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SectionHeader', () => ({ SectionHeader: () => null }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../TextAction', async () => (await import('./fake-native')).controls.TextAction);

import type { ClimbVideoBoard } from '../../../lib/video-post/climb-video-requests';
import { SendDetails, type PlaceOnDetails } from '../SendDetails';
import { targetWithoutClimb } from '../video-post-target';

const BOARDS = ['X', 'Y'].map((uuid): ClimbVideoBoard => ({
  uuid,
  name: uuid,
  gymUuid: 'gym',
  gymName: null,
  seenBy: 'EVERYONE',
}));
const target = (name: string) =>
  targetWithoutClimb({ boardName: 'kilter', uuid: name, name, angle: 40, isMirror: false }, '6a/V3');
type Chosen = Record<string, string | undefined>;

function Page({ first }: { first: Chosen }) {
  const [chosen, setChosen] = useState(first);
  const [picks, setPicks] = useState<ReadonlyMap<string, string>>(new Map());
  const [isAway, setAway] = useState(false);
  const placeOf = (id: string): PlaceOnDetails => ({
    log: { on: { kind: 'unseen' } } as PlaceOnDetails['log'],
    newLog: null,
    problem: null,
    isReady: true,
    watchers: 'Everyone can watch',
    picker: null,
    wallSize: null,
    board: BOARDS.find(({ uuid }) => uuid === chosen[id]) ?? null,
    boardName: 'kilter',
    boards: {
      boards: BOARDS,
      chosenUuid: chosen[id],
      list: 'ready',
      onPick: (uuid) => setChosen((before) => ({ ...before, [id]: uuid ?? undefined })),
      onPickSize: () => {},
      onAskAgain: () => {},
    },
  });
  if (isAway) {
    return <button onClick={() => setAway(false)}>come back</button>;
  }
  return (
    <>
      <SendDetails
        sends={Object.keys(first).map((id) => ({
          id,
          target: target(id),
          still: null,
          place: placeOf(id),
          problem: null,
          onPress: null,
        }))}
        leading={{ kind: 'back', onPress: () => setAway(true) }}
        number={2}
        isLinked={false}
        isBusy={false}
        boardPicks={picks}
        onBoardPicks={setPicks}
        onPost={() => {}}
      />
      <output>{Object.values(chosen).join(' ')}</output>
    </>
  );
}
const settled = () => act(async () => vi.dynamicImportSettled());
const open = async (first: Chosen) => {
  render(<Page first={first} />);
  await settled();
};
const rows = () => screen.getAllByTestId('details-board').map((row) => row.getAttribute('aria-label'));
const pick = async (row: number, board: string) => {
  fireEvent.click(screen.getAllByTestId('details-board')[row]);
  await settled();
  fireEvent.click(screen.getByRole('button', { name: board }));
  await settled();
  // The bar of the sheet comes after the one of the page.
  fireEvent.click(screen.getByRole('button', { name: 'close' }));
  await settled();
};
const tap = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const picked = () => screen.getByRole('status').textContent;
afterEach(cleanup);

it('changes the sends that the row showed, and not one that got the same board later', async () => {
  await open({ A: 'X', B: undefined });
  expect(rows()).toEqual(['Board, X, A', 'Board, Choose, B']);
  await pick(1, 'X');
  // Two answers, so two rows, also after they were away.
  expect(rows()).toEqual(['Board, X, A', 'Board, X, B']);
  await tap('back');
  await tap('come back');
  expect(rows()).toEqual(['Board, X, A', 'Board, X, B']);
  await pick(1, 'Y');
  expect([picked(), rows()]).toEqual(['X Y', ['Board, X, A', 'Board, Y, B']]);
});

it('says how many a row is about, and stays one row after one answer for both', async () => {
  await open({ A: undefined, B: undefined });
  expect([rows(), screen.getByTestId('details-watchers').textContent]).toEqual([
    ['Board, Choose, 2 sends'],
    'Everyone can watch2 sends',
  ]);
  await pick(0, 'Y');
  expect([picked(), rows()]).toEqual(['Y Y', ['Board, Y, 2 sends']]);
});

it('says how many and which when there are more rows', async () => {
  await open({ A: 'X', B: 'X', C: 'Y' });
  expect(rows()).toEqual(['Board, X, 2 sends · A, B', 'Board, Y, C']);
});
