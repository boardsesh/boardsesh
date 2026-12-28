// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import type { GymPickEditorBoard, GymPickForEditor, GymPickOptionForEditor } from '@boardsesh/graphql/operations';

type Children = { children?: ReactNode };

const state = vi.hoisted(() => ({
  gym: null as Gym | null,
  picks: [] as GymPickForEditor[],
  boards: [] as UserBoard[],
  params: {} as Record<string, string>,
  picksEnabled: true,
  editingEnabled: true,
  mutate: vi.fn(),
  onSaved: null as null | ((saved: GymPickForEditor[]) => void),
  share: vi.fn(),
  claimed: new Set<string>(),
  showToast: vi.fn(),
  sheetProps: null as null | {
    visible: boolean;
    boards: Array<{ board: GymPickEditorBoard; item: { title: string } }>;
    picked: ReadonlySet<string>;
    onAdd: (option: GymPickOptionForEditor, board: GymPickEditorBoard) => void;
  },
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
  useLocalSearchParams: () => state.params,
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data: unknown[];
    renderItem: (entry: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      data.map((item, index) => createElement('div', { key: index }, renderItem({ item, index }))),
      ListFooterComponent,
    ),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values?.count !== undefined ? `${key}:${values.count}` : key,
  }),
}));

vi.mock('../../../src/components/gym-page/use-gym-page-data', () => ({
  useGymPageGym: () => ({ data: state.gym, isLoading: false }),
}));
vi.mock('../../../src/components/gym-picks-editor/use-gym-picks-editor-data', () => ({
  useGymPicksForEditor: () => ({ data: state.picks, isLoading: false, isError: false, refetch: vi.fn() }),
  useSaveGymPicks: (_gymUuid: string, options?: { onSaved?: (saved: GymPickForEditor[]) => void }) => {
    state.onSaved = options?.onSaved ?? null;
    return { mutate: state.mutate };
  },
}));
vi.mock('../../../src/lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: () => ({ data: state.boards, isLoading: false }),
}));
vi.mock('../../../src/lib/spray/use-spray-label-options', () => ({ useSprayLabelOptions: () => undefined }));
vi.mock('../../../src/hooks/use-playlist-grade-band', () => ({ usePlaylistGradeBand: () => () => null }));
vi.mock('../../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast: state.showToast }) }));
vi.mock('../../../src/providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#fff', secondaryLabel: '#666', accent: '#97f' } }),
}));
vi.mock('../../../src/hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../src/lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../src/lib/gym-picks/gym-picks-flags', () => ({
  useGymPicksEnabled: () => state.picksEnabled,
  useGymPicksEditingEnabled: () => state.editingEnabled,
}));
// The live card's Share (the real one pulls the share sheet stack, and with it expo,
// into this route test), its once-per-gym claim (MMKV) and the card itself.
vi.mock('../../../src/hooks/use-gym-share-action', () => ({
  useGymShareAction: (gym: Gym) => (gym.isPublic && gym.slug ? state.share : null),
}));
vi.mock('../../../src/lib/gym-picks/gym-picks-live-prompt', () => ({
  claimGymPicksLivePrompt: (gymUuid: string) => !state.claimed.has(gymUuid) && Boolean(state.claimed.add(gymUuid)),
}));
vi.mock('../../../src/components/gym-picks-editor/GymPicksLivePrompt', () => ({
  GymPicksLivePrompt: ({ onShare, onClose }: { onShare: () => void; onClose: () => void }) =>
    createElement(
      'div',
      { 'data-testid': 'live-prompt' },
      createElement('button', { type: 'button', onClick: onShare }, 'live-share'),
      createElement('button', { type: 'button', onClick: onClose }, 'live-close'),
    ),
}));
vi.mock('../../../src/theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 } }));
vi.mock('../../../src/components/Text', () => ({
  Text: ({ children }: Children) => createElement('span', null, children),
}));
vi.mock('../../../src/components/Icon', () => ({ Icon: () => createElement('i') }));
vi.mock('../../../src/components/Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress, type: 'button' }, title),
}));
vi.mock('../../../src/components/ActivityIndicator', () => ({ ActivityIndicator: () => createElement('div') }));
vi.mock('../../../src/components/report-problem/WhoCanEdit', () => ({
  WhoCanEditGym: () => createElement('div', { 'data-testid': 'who-can-edit-gym' }),
}));
vi.mock('../../../src/components/gym-picks-editor/GymPicksEditorFooter', () => ({
  GymPicksEditorFooter: ({ pickCount, onAdd }: { pickCount: number; onAdd: () => void }) =>
    createElement('button', { type: 'button', onClick: onAdd, 'data-testid': 'add' }, `footer:${pickCount}`),
}));
vi.mock('../../../src/components/gym-picks-editor/GymPickEditorRow', () => ({
  GymPickEditorRow: ({
    pick,
    index,
    boardLabel,
    onAction,
  }: {
    pick: GymPickForEditor;
    index: number;
    boardLabel: string;
    onAction: (index: number, action: string) => void;
  }) =>
    createElement(
      'div',
      { 'data-testid': `row-${index}` },
      `${pick.playlist.name} on ${boardLabel}`,
      createElement('button', { type: 'button', onClick: () => onAction(index, 'moveDown') }, `down-${index}`),
      createElement('button', { type: 'button', onClick: () => onAction(index, 'remove') }, `remove-${index}`),
    ),
}));
vi.mock('../../../src/components/gym-picks-editor/GymPickAddSheet', () => ({
  GymPickAddSheet: (props: NonNullable<typeof state.sheetProps>) => {
    state.sheetProps = props;
    return null;
  },
}));

import GymPicksRoute from '../picks';

function makeBoard(uuid: string, name: string, boardType = 'tension'): UserBoard {
  return {
    uuid,
    name,
    boardType,
    layoutId: 10,
    sizeId: 1,
    setIds: '1',
    angle: 40,
    isAngleAdjustable: true,
  } as unknown as UserBoard;
}

function makePick(playlistUuid: string, position: number): GymPickForEditor {
  return {
    position,
    fitCount: 12,
    angle: 40,
    isVisibleToClimbers: true,
    shownToViewer: true,
    board: { uuid: 'tb2', name: 'Crux - TB2', boardType: 'tension', layoutId: 10, sizeId: 1, setIds: '1', angle: 40 },
    playlist: {
      uuid: playlistUuid,
      name: playlistUuid,
      boardType: 'tension',
      layoutId: 10,
      color: null,
      icon: null,
      climbCount: 12,
      gradeSummary: null,
      creator: null,
    },
  };
}

const order = (picks: GymPickForEditor[]) => picks.map((entry) => entry.playlist.uuid);

describe('GymPicksRoute', () => {
  beforeEach(() => {
    state.gym = { uuid: 'gym-1', name: 'Crux', canEdit: true } as unknown as Gym;
    state.picks = [makePick('intro', 0), makePick('warmup', 1)];
    state.boards = [makeBoard('tb2', 'Crux - TB2'), makeBoard('spray-1', 'Crux - Spray', 'spray')];
    state.params = { gymUuid: 'gym-1' };
    state.mutate.mockReset();
    state.onSaved = null;
    state.share.mockReset();
    state.claimed.clear();
    state.showToast.mockReset();
    state.sheetProps = null;
    state.picksEnabled = true;
    state.editingEnabled = true;
  });

  it('shows the closed state, not the editor, while the kill switch is on', () => {
    state.picksEnabled = false;
    render(<GymPicksRoute />);
    expect(screen.getByTestId('gym-picks-editor-closed')).toBeTruthy();
    expect(screen.getByText('mobile.gymPicksEditor.errors.closed')).toBeTruthy();
    expect(screen.queryByTestId('row-0')).toBeNull();
  });

  it('shows the closed state while staff authoring is not open to this account', () => {
    state.editingEnabled = false;
    state.params = { gymUuid: 'gym-1', add: '1' };
    render(<GymPicksRoute />);
    expect(screen.getByTestId('gym-picks-editor-closed')).toBeTruthy();
    expect(state.sheetProps).toBeNull();
  });

  it('shows who runs the listing, not the editor, to someone without edit access', () => {
    state.gym = { uuid: 'gym-1', name: 'Crux', canEdit: false } as unknown as Gym;
    render(<GymPicksRoute />);
    expect(screen.getByTestId('who-can-edit-gym')).toBeTruthy();
    expect(screen.queryByTestId('row-0')).toBeNull();
  });

  it('lists the picks in order with the board named as the gym page names it, and the count', () => {
    render(<GymPicksRoute />);
    expect(screen.getByTestId('row-0').textContent).toContain('intro on TB2');
    expect(screen.getByTestId('row-1').textContent).toContain('warmup');
    expect(screen.getByTestId('add').textContent).toBe('footer:2');
  });

  it('saves the whole list when a row moves or goes', () => {
    render(<GymPicksRoute />);
    fireEvent.click(screen.getByText('down-0'));
    expect(order(state.mutate.mock.calls[0][0])).toEqual(['warmup', 'intro']);
    fireEvent.click(screen.getByText('remove-1'));
    expect(order(state.mutate.mock.calls[1][0])).toEqual(['intro']);
  });

  it('sends nothing for a move off the end', () => {
    render(<GymPicksRoute />);
    fireEvent.click(screen.getByText('down-1'));
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it('opens the add sheet on arrival with add=1, offering the gym boards but no spray wall', () => {
    state.params = { gymUuid: 'gym-1', add: '1' };
    render(<GymPicksRoute />);
    expect(state.sheetProps?.visible).toBe(true);
    expect(state.sheetProps?.boards.map((choice) => choice.board.uuid)).toEqual(['tb2']);
    expect(state.sheetProps?.picked.has('tb2:intro')).toBe(true);
  });

  it('keeps the sheet closed without add=1 and opens it from Add a list', () => {
    render(<GymPicksRoute />);
    expect(state.sheetProps?.visible).toBe(false);
    fireEvent.click(screen.getByTestId('add'));
    expect(state.sheetProps?.visible).toBe(true);
  });

  it('adds a picked list at the end and closes the sheet', () => {
    state.params = { gymUuid: 'gym-1', add: '1' };
    render(<GymPicksRoute />);
    const sheet = state.sheetProps;
    if (!sheet) {
      throw new Error('The add sheet never rendered.');
    }
    const option: GymPickOptionForEditor = { fitCount: 9, angle: null, playlist: makePick('spray', 0).playlist };
    act(() => sheet.onAdd(option, sheet.boards[0].board));
    expect(order(state.mutate.mock.calls[0][0])).toEqual(['intro', 'warmup', 'spray']);
    expect(state.sheetProps?.visible).toBe(false);
  });

  it('says the cap instead of opening the sheet at 50 picks', () => {
    state.picks = Array.from({ length: 50 }, (_, index) => makePick(`list-${index}`, index));
    render(<GymPicksRoute />);
    fireEvent.click(screen.getByTestId('add'));
    expect(state.sheetProps?.visible).toBe(false);
    expect(state.showToast).toHaveBeenCalledWith('mobile.gymPicksEditor.errors.limit', 'error');
  });

  describe('the "Your picks are live" card', () => {
    const addFirstPick = (gym: Partial<Gym>) => {
      state.gym = { uuid: 'gym-1', name: 'Crux', canEdit: true, isPublic: true, slug: 'crux', ...gym } as Gym;
      state.picks = [];
      state.params = { gymUuid: 'gym-1', add: '1' };
      const view = render(<GymPicksRoute />);
      const sheet = state.sheetProps;
      if (!sheet) {
        throw new Error('The add sheet never rendered.');
      }
      const option: GymPickOptionForEditor = { fitCount: 9, angle: null, playlist: makePick('intro', 0).playlist };
      act(() => sheet.onAdd(option, sheet.boards[0].board));
      const saved = state.mutate.mock.calls[0][0] as GymPickForEditor[];
      state.picks = saved;
      act(() => state.onSaved?.(saved));
      view.rerender(<GymPicksRoute />);
    };

    it('shows above the list once the first pick on an empty gym saves, with Share', () => {
      addFirstPick({});
      expect(screen.getByTestId('live-prompt')).toBeTruthy();
      fireEvent.click(screen.getByText('live-share'));
      expect(state.share).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByText('live-close'));
      expect(screen.queryByTestId('live-prompt')).toBeNull();
    });

    it('never shows for a private gym, and leaves its claim unspent', () => {
      addFirstPick({ isPublic: false });
      expect(screen.queryByTestId('live-prompt')).toBeNull();
      expect(state.claimed.size).toBe(0);
    });

    it('never shows for adds to a gym that already has picks', () => {
      render(<GymPicksRoute />);
      act(() => state.onSaved?.(state.picks));
      expect(screen.queryByTestId('live-prompt')).toBeNull();
    });
  });
});
