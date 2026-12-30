// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { GymPickOptionForEditor } from '@boardsesh/graphql/operations';

type Children = { children?: ReactNode };

const state = vi.hoisted(() => ({
  pages: [] as GymPickOptionForEditor[][],
  hasNextPage: true,
  isError: false,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
}));

vi.mock('react-native', () => ({
  View: ({ children }: Children) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }: {
    data: unknown[];
    renderItem: (entry: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item, index) => createElement('div', { key: index }, renderItem({ item, index }))),
      ListFooterComponent,
    ),
}));
vi.mock('../../../hooks/use-playlist-grade-band', () => ({ usePlaylistGradeBand: () => () => null }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 3: 12, 4: 16, 6: 24, 8: 32 } }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'busy' }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, testID }: { title: string; onPress: () => void; testID?: string }) =>
    createElement('button', { onClick: onPress, type: 'button', 'data-testid': testID }, title),
}));
vi.mock('../../playlist/PlaylistListRow', () => ({
  PlaylistListRow: ({ name }: { name: string }) => createElement('div', null, name),
  PlaylistListRowSeparator: () => null,
}));
vi.mock('../use-gym-picks-editor-data', () => ({
  useGymPicksErrorCopy: () => () => 'error',
  useGymPickOptions: () => ({
    query: {
      data: { pages: state.pages.map((options) => ({ options, nextCursor: null })) },
      isLoading: false,
      isError: state.isError,
      error: null,
      refetch: vi.fn(),
      hasNextPage: state.hasNextPage,
      isFetchingNextPage: state.isFetchingNextPage,
      fetchNextPage: state.fetchNextPage,
    },
    options: state.pages.flat(),
  }),
}));

import { AUTO_EMPTY_PAGES, AUTO_FILL_OPTIONS, GymPickListStep } from '../GymPickListStep';

function option(uuid: string, fitCount: number): GymPickOptionForEditor {
  return {
    fitCount,
    angle: null,
    playlist: {
      uuid,
      name: uuid,
      boardType: 'kilter',
      layoutId: 1,
      color: null,
      icon: null,
      climbCount: 10,
      gradeSummary: null,
      creator: null,
    },
  };
}

const renderStep = (boardType = 'kilter') =>
  render(
    <GymPickListStep
      gymUuid="gym-1"
      boardUuid="board-1"
      boardType={boardType}
      search=""
      picked={new Set()}
      onPick={vi.fn()}
    />,
  );

describe('GymPickListStep', () => {
  beforeEach(() => {
    state.pages = [];
    state.hasNextPage = true;
    state.isError = false;
    state.isFetchingNextPage = false;
    state.fetchNextPage.mockReset();
  });

  it('reads the next page on its own while every list so far misses the board', () => {
    state.pages = [[option('a', 0)]];
    renderStep();
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('busy')).toBeTruthy();
  });

  it('stops reading on its own after its page budget and offers one more page per tap', () => {
    state.pages = Array.from({ length: AUTO_EMPTY_PAGES }, (_, page) => [option(`miss-${page}`, 0)]);
    renderStep();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('gym-pick-options-show-older'));
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('never reads on its own after a failed page', () => {
    state.pages = [[option('a', 0)]];
    state.isError = true;
    renderStep();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
    expect(screen.getByText('error')).toBeTruthy();
  });

  it('lists only the lists that light on the board', () => {
    state.pages = [[option('miss', 0), option('fits', 3)]];
    state.hasNextPage = false;
    renderStep();
    expect(screen.getByText('fits')).toBeTruthy();
    expect(screen.queryByText('miss')).toBeNull();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
  });

  it.each(['kilter', 'tension'])('says circuits come across from a linked account on a %s board', (boardType) => {
    state.hasNextPage = false;
    renderStep(boardType);
    expect(screen.getByText('mobile.gymPicksEditor.sheet.circuitsNote')).toBeTruthy();
    expect(screen.getByText('mobile.gymPicksEditor.sheet.noOptions')).toBeTruthy();
  });

  it('leaves the circuits line off a board whose lists never come from Tension or Kilter', () => {
    state.hasNextPage = false;
    renderStep('moonboard');
    expect(screen.queryByText('mobile.gymPicksEditor.sheet.circuitsNote')).toBeNull();
  });

  it('keeps reading on its own while too few lists fit to fill a screen', () => {
    state.pages = [[option('fits', 3)]];
    renderStep();
    expect(screen.getByText('fits')).toBeTruthy();
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('busy')).toBeTruthy();
  });

  it('stops reading on its own once a screen of lists fits', () => {
    state.pages = [Array.from({ length: AUTO_FILL_OPTIONS }, (_, index) => option(`fits-${index}`, 1))];
    renderStep();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('gym-pick-options-show-older')).toBeNull();
  });

  it('offers one more page per tap under a short list once its page budget is spent', () => {
    state.pages = Array.from({ length: AUTO_EMPTY_PAGES }, (_, page) => [option(`fits-${page}`, 1)]);
    renderStep();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
    expect(screen.getByText('fits-0')).toBeTruthy();
    fireEvent.click(screen.getByTestId('gym-pick-options-show-older'));
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('never reads on its own after a failed page, and offers a retry under the rows', () => {
    state.pages = [[option('fits', 1)]];
    state.isError = true;
    renderStep();
    expect(state.fetchNextPage).not.toHaveBeenCalled();
    expect(screen.getByText('fits')).toBeTruthy();
    expect(screen.getByText('error')).toBeTruthy();
    fireEvent.click(screen.getByTestId('gym-pick-options-retry-older'));
    expect(state.fetchNextPage).toHaveBeenCalledTimes(1);
  });
});
