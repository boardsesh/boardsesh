// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('@shopify/flash-list', async () => ({
  FlashList: (await import('../../video-player/__tests__/fake-list')).List,
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../NewLogForm', () => ({ NewLogStatus: () => null, NewLogTries: () => null }));
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../../privacy/AudiencePicker', () => ({
  SOCIAL_AUDIENCES: [],
  AudiencePicker: ({ onChange }: { onChange: (next: string) => void }) => (
    <button onClick={() => onChange('followers')}>only followers</button>
  ),
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => ({ effectiveOffline: false }) }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: undefined }),
  useSetContentAudience: () => ({ mutateAsync: async () => {} }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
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

import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import type { ClimbVideoBoard } from '../../../lib/video-post/climb-video-requests';
import { SendDetails, type PlaceOnDetails } from '../SendDetails';
import type { LogOnPost } from '../log-on-post';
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
type Given = {
  layouts?: Record<string, number>;
  isLogs?: boolean;
  /** Without one it has all of them. */
  boardsOf?: Record<string, string[]>;
  /** What their logs say, when that is not that it can go up. */
  logs?: Record<string, LogOnPost>;
};

function Page({ first, layouts = {}, isLogs = false, boardsOf = {}, logs = {} }: { first: Chosen } & Given) {
  const [chosen, setChosen] = useState(first);
  const [seenBy, setSeenBy] = useState<Record<string, PrivacyAudience>>({});
  const [isAway, setAway] = useState(false);
  const placeOf = (id: string): PlaceOnDetails => {
    const audience = seenBy[id] ?? 'public';
    const say = (uuid: string | null | undefined) => setChosen((before) => ({ ...before, [id]: uuid ?? undefined }));
    return {
      log: { on: logs[id] ?? { kind: 'unseen' }, audience } as PlaceOnDetails['log'],
      newLog: null,
      problem: null,
      isReady: !logs[id],
      watchers: audience === 'public' ? 'Everyone can watch' : 'Followers can watch',
      picker: isLogs
        ? {
            kind: 'new',
            privacy: {
              enabled: true,
              isPrivate: false,
              revisionChanged: false,
              audience,
              publication: undefined,
              chooseAudience: (next) => setSeenBy((before) => ({ ...before, [id]: next })),
            },
          }
        : null,
      wallSize: null,
      board: BOARDS.find(({ uuid }) => uuid === chosen[id]) ?? null,
      boardName: 'kilter',
      layoutId: layouts[id] ?? 1,
      boards: {
        boards: BOARDS.filter(({ uuid }) => boardsOf[id]?.includes(uuid) ?? true),
        chosenUuid: chosen[id],
        list: 'ready',
        answer: { board: BOARDS.find(({ uuid }) => uuid === chosen[id]) ?? null, wallSize: null },
        onAnswer: (answer) => say(answer?.board?.uuid),
        onPick: say,
        onPickSize: () => {},
        onAskAgain: () => {},
      },
    };
  };
  if (isAway) {
    return <button onClick={() => setAway(false)}>come back</button>;
  }
  return (
    <>
      <SendDetails
        sends={Object.keys(first).map((id) => ({
          id,
          target: target(id),
          still: <i>{`still of ${id}`}</i>,
          place: placeOf(id),
          problem: null,
          onPress: null,
        }))}
        leading={{ kind: 'back', onPress: () => setAway(true) }}
        number={2}
        isLinked={false}
        isBusy={false}
        onPost={() => {}}
      />
      <output>{Object.values(chosen).map(String).join(' ')}</output>
    </>
  );
}
const settled = () => act(async () => vi.dynamicImportSettled());
const open = async (first: Chosen, given: Given = {}) => {
  render(<Page first={first} {...given} />);
  await settled();
};
const labels = (testId: string) => screen.getAllByTestId(testId).map((row) => row.getAttribute('aria-label'));
const rows = () => labels('details-board');
const publicBoard = (label: string) =>
  `${label}, Your video can show the board and gym names. You can change or hide them here.`;
const tap = async (name: string, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
const openRow = async (row: number, testId = 'details-board') => {
  fireEvent.click(screen.getAllByTestId(testId)[row]);
  await settled();
};
// The bar of the sheet comes after the one of the page.
const close = () => tap('close');
const still = (name: string) => screen.getByRole<HTMLButtonElement>('togglebutton', { name });
const ticks = () =>
  screen
    .queryAllByRole('togglebutton')
    .map((each) => [each.getAttribute('aria-label'), each.getAttribute('aria-checked')]);
const picked = () => screen.getByRole('status').textContent;
afterEach(cleanup);

it('has one row for one answer, which names the sends for a screen reader and nobody else', async () => {
  await open({ A: undefined, B: undefined });
  expect(rows()).toEqual(['Board, Choose board, 2 sends: A, B']);
  expect(screen.getByTestId('details-board').textContent).toBe('Choose board');
  expect(labels('details-watchers')).toEqual(['Everyone can watch, 2 sends: A, B']);
});

it('has one row per answer, each with its stills, and those are silent', async () => {
  await open({ A: 'X', B: 'X', C: 'Y' });
  expect(rows()).toEqual([publicBoard('Board, X, 2 sends: A, B'), publicBoard('Board, Y, 1 send: C')]);
  const [both] = screen.getAllByTestId('details-board');
  expect(both.querySelector('[aria-hidden="true"]')?.textContent).toBe('still of Astill of B');
});

it('counts the stills that do not fit', async () => {
  await open({ A: 'X', B: 'X', C: 'X', D: 'X', E: 'X', F: 'Y' });
  const [five] = screen.getAllByTestId('details-board');
  expect(five.querySelector('[aria-hidden="true"]')?.textContent).toBe('still of Astill of Bstill of C+2');
});

it('gives a tap to every ticked send', async () => {
  await open({ A: undefined, B: undefined });
  await openRow(0);
  expect(ticks()).toEqual([
    ['A', 'true'],
    ['B', 'true'],
  ]);
  await tap('Y');
  await close();
  expect([picked(), rows()]).toEqual(['Y Y', [publicBoard('Board, Y, 2 sends: A, B')]]);
});

it('splits the row when one is unticked, and puts it back together when the answers are the same again', async () => {
  await open({ A: 'X', B: 'X' });
  await openRow(0);
  await tap('B', 'togglebutton');
  expect(picked()).toBe('X undefined');
  // Somebody has to keep the answer.
  expect([still('A').disabled, still('B').disabled]).toEqual([true, false]);
  await close();
  expect(rows()).toEqual([publicBoard('Board, X, 1 send: A'), 'Board, Choose board, 1 send: B']);
  await openRow(1);
  // For one send there is nobody to leave out.
  expect(ticks()).toEqual([]);
  await tap('X');
  await close();
  expect(rows()).toEqual([publicBoard('Board, X, 2 sends: A, B')]);
});

it('gives each send back what it had when it is left out of a new answer', async () => {
  await open({ A: 'X', B: 'X' });
  await openRow(0);
  await tap('Y');
  expect(picked()).toBe('Y Y');
  await tap('A', 'togglebutton');
  expect(picked()).toBe('X Y');
  await tap('A', 'togglebutton');
  expect(picked()).toBe('Y Y');
  await tap('A', 'togglebutton');
  await close();
  expect(rows()).toEqual([publicBoard('Board, X, 1 send: A'), publicBoard('Board, Y, 1 send: B')]);
});

it('starts with everybody ticked each time, and keeps the answers of the last time', async () => {
  await open({ A: 'X', B: 'X', C: 'X' });
  await openRow(0);
  await tap('C', 'togglebutton');
  await tap('Y');
  await close();
  expect([picked(), rows()]).toEqual([
    'Y Y X',
    [publicBoard('Board, Y, 2 sends: A, B'), publicBoard('Board, X, 1 send: C')],
  ]);
  await openRow(0);
  expect(ticks()).toEqual([
    ['A', 'true'],
    ['B', 'true'],
  ]);
  await tap('B', 'togglebutton');
  expect(picked()).toBe('Y undefined X');
});

it('never has one row for two layouts, and one for who can watch them', async () => {
  await open({ A: 'X', B: 'X' }, { layouts: { A: 1, B: 8 } });
  expect(rows()).toEqual([publicBoard('Board, X, 1 send: A'), publicBoard('Board, X, 1 send: B')]);
  expect(labels('details-watchers')).toEqual(['Everyone can watch, 2 sends: A, B']);
});

it('asks who can watch once for all of them, and leaves one out the same way', async () => {
  await open({ A: 'X', B: 'X' }, { isLogs: true });
  await openRow(0, 'details-watchers');
  await tap('only followers');
  expect(labels('details-watchers')).toEqual(['Followers can watch, 2 sends: A, B']);
  await tap('B', 'togglebutton');
  expect(labels('details-watchers')).toEqual(['Followers can watch, 1 send: A', 'Everyone can watch, 1 send: B']);
});

it('folds a long list, and unfolds it', async () => {
  await open(Object.fromEntries([...'ABCDEF'].map((id) => [id, 'X'])));
  const shown = () => screen.getAllByTestId(/^details-send-/).length;
  expect([shown(), screen.getByTestId('details-more').textContent]).toEqual([3, 'still of Dstill of Estill of F+3']);
  await tap('Show all 6 sends');
  expect([shown(), screen.queryByTestId('details-more')]).toEqual([6, null]);
});

it('can’t tick one again for a board that it can’t have', async () => {
  await open({ A: 'X', B: 'X' }, { boardsOf: { B: ['X'] } });
  await openRow(0);
  // What all of them can have.
  expect(screen.queryByRole('button', { name: 'Y' })).toBeNull();
  await tap('B', 'togglebutton');
  expect(still('B').disabled).toBe(false);
  await tap('Y');
  expect([picked(), still('B').disabled]).toEqual(['Y X', true]);
  await tap('X');
  expect(still('B').disabled).toBe(false);
});

const post = () => screen.getByTestId<HTMLButtonElement>('details-post');
const SIX = Object.fromEntries([...'ABCDEF'].map((id) => [id, 'X']));

it('never folds the one that Post waits for them to answer', async () => {
  await open(SIX, { logs: { E: { kind: 'which' }, F: { kind: 'getting', hasFailed: true } } });
  expect(post().disabled).toBe(true);
  expect(screen.getAllByTestId(/^details-send-/).map(({ dataset }) => dataset.testid?.at(-1))).toEqual([...'ABCEF']);
});

it('folds one that is on its way, and the button says that it waits', async () => {
  await open(SIX, { logs: { E: { kind: 'getting', hasFailed: false } } });
  expect(screen.getAllByTestId(/^details-send-/).length).toBe(3);
  expect([post().disabled, post().getAttribute('aria-busy')]).toEqual([true, 'true']);
});
