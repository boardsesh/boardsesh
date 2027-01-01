// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { phone, serverAnswer, settled, TARGET, type Asked } from './place-harness';

// The page before Post with two sends on it. Each has its own log, and a board that follows that log until they say.

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('@shopify/flash-list', async () => ({
  FlashList: (await import('../../video-player/__tests__/fake-list')).List,
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h4>{title}</h4> }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('../../TextAction', async () => (await import('./fake-native')).controls.TextAction);
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../NewLogForm', () => ({ NewLogStatus: () => null, NewLogTries: () => null }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);

import { SendDetails } from '../SendDetails';
import { approvedPlace } from '../approved-place';
import { usePlaceToPost, type ApprovedPlace, type PlaceToPost } from '../use-place-to-post';

/** Both started from a log on board x. */
const sendOf = (name: string) => ({
  target: { ...TARGET, layoutId: 8, climb: { ...TARGET.climb, name } },
  filmedMs: null,
});
const [A, B] = [sendOf('A'), sendOf('B')];
const noop = () => {};

type Approved = Partial<Record<'A' | 'B', ApprovedPlace>>;
async function open(approved: Approved = {}) {
  const now = {} as Record<'A' | 'B', PlaceToPost>;
  const [approvedA, approvedB] = [{ approved: approved.A ?? null }, { approved: approved.B ?? null }];
  function Page() {
    now.A = usePlaceToPost(A, approvedA);
    now.B = usePlaceToPost(B, approvedB);
    return (
      <SendDetails
        sends={[A, B].map(({ target }) => ({
          id: target.climb.name,
          target,
          still: null,
          place: now[target.climb.name as 'A' | 'B'],
          problem: null,
          onPress: null,
        }))}
        leading={{ kind: 'back', onPress: noop }}
        number={2}
        isLinked={false}
        isBusy={false}
        onPost={noop}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page />
    </QueryClientProvider>,
  );
  await settled();
  const said = (send: 'A' | 'B') => now[send].board?.uuid ?? now[send].wallSize?.id ?? null;
  return {
    now,
    said: () => [said('A'), said('B')],
    /** On the page of that video, which is where a log is chosen. */
    pickLog: async (send: 'A' | 'B', log: string) => {
      act(() => now[send].log.choices.onPick(log));
      await settled();
    },
  };
}
const rows = () => screen.getAllByTestId('details-board').map((row) => row.getAttribute('aria-label'));
const openRow = async (row: number) => {
  fireEvent.click(screen.getAllByTestId('details-board')[row]);
  await settled();
};
const tap = async (role: string, name: string) => {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole(role, { name }));
  await settled();
};
const pick = async (row: number, answer: string) => {
  await openRow(row);
  await tap('radio', answer);
  await tap('button', 'close');
};

it('leaves the board of one send alone when the other gets another log, and that one follows it', async () => {
  const page = await open();
  expect(rows()).toEqual(['Board, Board x, 2 sends: A, B']);
  await page.pickLog('B', 'log-y');
  expect(page.said()).toEqual(['x', 'y']);
  // In the order of the sends: the second row is about B.
  await pick(1, 'Board home');
  expect(page.said()).toEqual(['x', 'home']);
  await page.pickLog('A', 'log-y');
  expect(page.said()).toEqual(['y', 'home']);
  await pick(0, 'Board home');
  await page.pickLog('A', 'log-x');
  expect(page.said()).toEqual(['home', 'home']);
  // The same answer again, so one row.
  expect(rows()).toEqual(['Board, Board home, 2 sends: A, B']);
});

it('does the same with the size of a wall, and changes one of them from the row they share', async () => {
  phone.sizes = [
    { id: 25, label: '10×12 · Full Ride' },
    { id: 17, label: '7×10 · Full Ride' },
  ];
  const page = await open();
  await page.pickLog('B', 'log-y');
  await pick(1, '7×10 · Full Ride');
  expect(rows()[1]).toBe('Board, Kilter Homewall · 7 by 10 · Full Ride, 1 send: B');
  await pick(0, '7×10 · Full Ride');
  expect([page.said(), rows().length]).toEqual([[17, 17], 1]);
  await openRow(0);
  await tap('togglebutton', 'B');
  // Nobody has said it for B any more.
  expect([page.said(), page.now.B.isBoardOpen]).toEqual([[17, null], true]);
  await tap('radio', '10×12 · Full Ride');
  // Now it is clear that they meant A, so B keeps what it had.
  expect([page.said(), page.now.B.isBoardOpen]).toEqual([[25, 17], false]);
});

it('gives a send its guess back with the log that it came from, not only the board', async () => {
  const page = await open();
  await openRow(0);
  await tap('radio', 'Board home');
  await tap('togglebutton', 'B');
  await tap('button', 'close');
  expect(page.said()).toEqual(['home', 'x']);
  // B was never answered here, so it still follows its log.
  await page.pickLog('B', 'log-y');
  await page.pickLog('A', 'log-y');
  expect(page.said()).toEqual(['home', 'y']);
});

it('never guesses a board again for a send that was taken out of it', async () => {
  const page = await open();
  await openRow(0);
  await tap('togglebutton', 'B');
  await tap('button', 'close');
  expect(rows()).toEqual(['Board, Board x, 1 send: A', 'Board, Choose board, 1 send: B']);
  const left = approvedPlace(page.now.B);
  expect(left).toMatchObject({ board: null, isBoardOpen: true, isBoardLeftOpen: true });
  cleanup();
  const again = await open({ B: left ?? undefined });
  expect([again.said(), again.now.B.isBoardOpen]).toEqual([['x', null], true]);
});

it.each([
  ['and nothing else', async () => {}, 'x'],
  ['and named it for the other', () => tap('radio', 'Board x'), 'x'],
])('keeps one open that they took out before the boards were there, %s', async (_what, then, saidForA) => {
  const answer = Promise.withResolvers<void>();
  phone.active = { uuid: 'x', name: 'Board x', boardType: 'kilter', layoutId: 8 };
  phone.answer = async (asked) => {
    await answer.promise;
    return serverAnswer(asked as Asked);
  };
  const page = await open();
  expect(rows()).toEqual(['Board, Choose board, 2 sends: A, B']);
  await openRow(0);
  await tap('togglebutton', 'B');
  await then();
  await tap('button', 'close');
  answer.resolve();
  await settled();
  // Both of their logs were on that very board.
  expect([page.said(), page.now.B.isBoardOpen]).toEqual([[saidForA, null], true]);
});
