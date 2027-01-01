// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { phone, settled, TARGET } from './place-harness';

// The page before Post with two sends on it. Each has its own log, and a board that follows that log until they say.

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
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
import { usePlaceToPost, type PlaceToPost } from '../use-place-to-post';

/** Both started from a log on board x. */
const sendOf = (name: string) => ({
  target: { ...TARGET, layoutId: 8, climb: { ...TARGET.climb, name } },
  filmedMs: null,
});
const [A, B] = [sendOf('A'), sendOf('B')];
const APPROVED = { approved: null };
const noop = () => {};

async function open() {
  const now = {} as Record<'A' | 'B', PlaceToPost>;
  function Page() {
    const [picks, setPicks] = useState<ReadonlyMap<string, string>>(new Map());
    now.A = usePlaceToPost(A, APPROVED);
    now.B = usePlaceToPost(B, APPROVED);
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
        boardPicks={picks}
        onBoardPicks={setPicks}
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
    said: () => [said('A'), said('B')],
    /** On the page of that video, which is where a log is chosen. */
    pickLog: async (send: 'A' | 'B', log: string) => {
      act(() => now[send].log.choices.onPick(log));
      await settled();
    },
  };
}
const rows = () => screen.getAllByTestId('details-board').map((row) => row.getAttribute('aria-label'));
const pick = async (row: number, answer: string) => {
  fireEvent.click(screen.getAllByTestId('details-board')[row]);
  await settled();
  const sheet = within(screen.getByRole('dialog'));
  fireEvent.click(sheet.getByRole('radio', { name: answer }));
  await settled();
  fireEvent.click(sheet.getByRole('button', { name: 'close' }));
  await settled();
};

it('leaves the board of one send alone when the other gets another log, and that one follows it', async () => {
  const page = await open();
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
  // Two answers, so still two rows.
  expect(rows()).toHaveLength(2);
});

it('does the same with the size of a wall', async () => {
  phone.sizes = [
    { id: 25, label: '10×12 · Full Ride' },
    { id: 17, label: '7×10 · Full Ride' },
  ];
  const page = await open();
  await page.pickLog('B', 'log-y');
  await pick(1, '7×10 · Full Ride');
  expect(page.said()).toEqual(['x', 17]);
  expect(rows()[1]).toBe('Board, Kilter Homewall · 7 by 10 · Full Ride, B');
  await page.pickLog('A', 'log-y');
  expect(page.said()).toEqual(['y', 17]);
  await pick(0, '7×10 · Full Ride');
  // The same size from two answers. Changing one leaves the other.
  expect([page.said(), rows().length]).toEqual([[17, 17], 2]);
  await pick(0, '10×12 · Full Ride');
  expect(page.said()).toEqual([25, 17]);
});
