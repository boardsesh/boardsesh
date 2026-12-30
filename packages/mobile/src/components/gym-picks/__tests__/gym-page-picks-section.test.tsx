// @vitest-environment jsdom
import { createElement, Fragment, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { GymPickRow } from '@boardsesh/graphql/operations';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { gym?: string; count?: number }) => {
      const value = options?.gym ?? options?.count;
      return value == null ? key : `${key}:${value}`;
    },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: '#666' } }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4 } }));
vi.mock('../../../hooks/use-playlist-grade-band', () => ({ usePlaylistGradeBand: () => () => null }));
vi.mock('../../../lib/playlists/playlist-cover-board', () => ({
  playlistCoverRenderProps: () => ({}),
  resolvePlaylistCoverRender: () => null,
}));
vi.mock('../../../lib/playlists/playlist-cover-grade', () => ({ playlistCoverGradeProps: () => ({}) }));
vi.mock('../../../lib/discover/discover-card-social', () => ({ captionGrade: () => null }));
// The page hooks beside the section are not called here.
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticLight: vi.fn() }));
vi.mock('../../../lib/graphql/hooks/use-gym-picks', () => ({ useGymPicks: vi.fn() }));
vi.mock('../../../lib/gym-picks/use-open-gym-pick', () => ({ useOpenGymPick: vi.fn() }));
vi.mock('../../../lib/gym-picks/gym-picks-dismissed', () => ({ useGymPicksDismissed: vi.fn() }));
vi.mock('../../../lib/gym-picks/gym-picks-flags', () => ({
  useGymPicksEnabled: vi.fn(),
  useGymPicksEditingEnabled: vi.fn(),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    onPress,
    testID,
    accessibilityLabel,
  }: {
    onPress: () => void;
    testID?: string;
    accessibilityLabel?: string;
  }) =>
    createElement('button', {
      type: 'button',
      onClick: onPress,
      'data-testid': testID,
      'aria-label': accessibilityLabel,
    }),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-testid': testID }, label),
}));
vi.mock('../../playlist/PlaylistCard', () => ({
  PlaylistCard: ({ name, onPress }: { name: string; onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-testid': 'pick-card' }, name),
}));
vi.mock('../AddGymPickCard', () => ({
  AddGymPickCard: ({ onPress }: { onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress, 'data-testid': 'gym-picks-add-card' }, 'add'),
}));
// The shelf as a plain list: its header, then every card through renderItem.
vi.mock('../../playlist/PlaylistShelf', () => ({
  PlaylistShelf: ({
    title,
    caption,
    trailing,
    items,
    renderItem,
    keyExtractor,
  }: {
    title: string;
    caption?: string;
    trailing?: ReactNode;
    items: readonly unknown[];
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    keyExtractor: (item: unknown, index: number) => string;
  }) =>
    createElement(
      'section',
      null,
      createElement('h2', null, title),
      caption ? createElement('p', null, caption) : null,
      trailing,
      items.map((item, index) =>
        createElement(Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index })),
      ),
    ),
}));

import { useGymPicks } from '../../../lib/graphql/hooks/use-gym-picks';
import { useGymPicksDismissed } from '../../../lib/gym-picks/gym-picks-dismissed';
import { useGymPicksEditingEnabled, useGymPicksEnabled } from '../../../lib/gym-picks/gym-picks-flags';
import { isGymViewerResolved } from '../../gym-page/gym-page-view-model';
import { GymPagePicksSection, useGymPagePicks } from '../../gym-page/GymPagePicks';

function pick(playlistUuid: string, boardUuid = 'board-a'): GymPickRow {
  return {
    position: 0,
    fitCount: null,
    angle: null,
    isVisibleToClimbers: true,
    shownToViewer: true,
    board: {
      uuid: boardUuid,
      name: 'Tension Board 2',
      boardType: 'tension',
      layoutId: 9,
      sizeId: 1,
      setIds: '1',
      angle: 40,
    } as GymPickRow['board'],
    playlist: { uuid: playlistUuid, boardType: 'tension', name: `List ${playlistUuid}`, climbCount: 12 },
  };
}

const handlers = () => ({ onOpenPick: vi.fn(), onEdit: vi.fn(), onAdd: vi.fn(), onDismiss: vi.fn() });

afterEach(cleanup);

describe('GymPagePicksSection', () => {
  it('shows a climber the picks with who chose them and a ✕, never the + card or Edit', () => {
    const props = handlers();
    render(
      <GymPagePicksSection
        section={{ mode: 'climber' }}
        picks={[pick('p1'), pick('p2')]}
        gymName="Toolbox"
        {...props}
      />,
    );
    expect(screen.getByText('mobile.gymPicks.title')).toBeTruthy();
    expect(screen.getByText('mobile.gymPicks.captionClimber:Toolbox')).toBeTruthy();
    expect(screen.getAllByTestId('pick-card')).toHaveLength(2);
    expect(screen.queryByTestId('gym-picks-add-card')).toBeNull();
    expect(screen.queryByTestId('gym-picks-edit')).toBeNull();
    fireEvent.click(screen.getByTestId('gym-picks-dismiss'));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('opens a pick with its place on the shelf', () => {
    const props = handlers();
    const picks = [pick('p1'), pick('p1', 'board-b')];
    render(<GymPagePicksSection section={{ mode: 'climber' }} picks={picks} gymName="Toolbox" {...props} />);
    fireEvent.click(screen.getAllByTestId('pick-card')[1]);
    expect(props.onOpenPick).toHaveBeenCalledWith(picks[1], 1);
  });

  it('ends the staff shelf with the + card, and gives staff Edit instead of the ✕', () => {
    const props = handlers();
    render(
      <GymPagePicksSection
        section={{ mode: 'staff', authoring: true }}
        picks={[pick('p1')]}
        gymName="Toolbox"
        {...props}
      />,
    );
    expect(screen.getByText('mobile.gymPicks.captionStaffPicks')).toBeTruthy();
    expect(screen.queryByTestId('gym-picks-dismiss')).toBeNull();
    const cards = screen.getAllByRole('button').map((button) => button.getAttribute('data-testid'));
    expect(cards.slice(-2)).toEqual(['pick-card', 'gym-picks-add-card']);
    fireEvent.click(screen.getByTestId('gym-picks-add-card'));
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('gym-picks-edit'));
    expect(props.onEdit).toHaveBeenCalledTimes(1);
  });

  it('gives staff with no picks only the + card', () => {
    render(
      <GymPagePicksSection section={{ mode: 'staff', authoring: true }} picks={[]} gymName="Toolbox" {...handlers()} />,
    );
    expect(screen.queryAllByTestId('pick-card')).toHaveLength(0);
    // Nothing on Climbs to explain yet: the caption only says who picks are for.
    expect(screen.getByText('mobile.gymPicks.captionStaff')).toBeTruthy();
    expect(screen.getByTestId('gym-picks-add-card')).toBeTruthy();
    expect(screen.queryByTestId('gym-picks-edit')).toBeNull();
  });

  it('shows staff without the editing flag their picks with no + card and no Edit', () => {
    render(
      <GymPagePicksSection
        section={{ mode: 'staff', authoring: false }}
        picks={[pick('p1')]}
        gymName="Toolbox"
        {...handlers()}
      />,
    );
    expect(screen.getAllByTestId('pick-card')).toHaveLength(1);
    expect(screen.queryByTestId('gym-picks-add-card')).toBeNull();
    expect(screen.queryByTestId('gym-picks-edit')).toBeNull();
  });
});

describe('useGymPagePicks: the count Start here reads', () => {
  it.each([
    ['nothing while the read is out', [], false, null],
    ['zero once it answers with none', [], true, 0],
    ['how many there are', [pick('p1'), pick('p2')], true, 2],
  ])('says %s', (_label, picks, loaded, expected) => {
    vi.mocked(useGymPicksEnabled).mockReturnValue(true);
    vi.mocked(useGymPicksEditingEnabled).mockReturnValue(true);
    vi.mocked(useGymPicksDismissed).mockReturnValue({ dismissed: false, dismiss: vi.fn(), restore: vi.fn() });
    vi.mocked(useGymPicks).mockReturnValue({ picks, loaded, isLoading: !loaded, refetch: vi.fn() } as never);
    const { result } = renderHook(() =>
      useGymPagePicks({
        gymUuid: 'gym-1',
        gymName: 'Crux',
        isStaff: true,
        viewerId: 'staff-1',
        identityResolved: true,
        stack: 'root',
      }),
    );
    expect(result.current.pickCount).toBe(expected);
  });
});

describe('useGymPagePicks: one read per viewer', () => {
  const refetch = vi.fn();
  function renderPicks(
    identity: { authLoading: boolean; isAuthenticated: boolean; viewerId: string | undefined },
    killed = false,
  ) {
    vi.mocked(useGymPicksEnabled).mockReturnValue(!killed);
    vi.mocked(useGymPicksEditingEnabled).mockReturnValue(false);
    vi.mocked(useGymPicksDismissed).mockReturnValue({ dismissed: false, dismiss: vi.fn(), restore: vi.fn() });
    vi.mocked(useGymPicks).mockReturnValue({ picks: [], loaded: false, isLoading: false, refetch } as never);
    const { result } = renderHook(() =>
      useGymPagePicks({
        gymUuid: 'gym-1',
        gymName: 'Toolbox',
        isStaff: false,
        viewerId: identity.viewerId,
        identityResolved: isGymViewerResolved(identity.authLoading, identity.isAuthenticated, identity.viewerId),
        stack: 'root',
      }),
    );
    return { args: vi.mocked(useGymPicks).mock.lastCall, refresh: result.current.refetch };
  }

  it('waits while auth is loading', () => {
    expect(renderPicks({ authLoading: true, isAuthenticated: false, viewerId: undefined }).args?.[1]).toEqual({
      enabled: false,
      viewerId: null,
    });
  });

  it('waits for a signed-in climber’s id, so they are never read as nobody first', () => {
    expect(renderPicks({ authLoading: false, isAuthenticated: true, viewerId: undefined }).args?.[1].enabled).toBe(
      false,
    );
  });

  it('reads once auth settles: under the id when signed in, as nobody when signed out', () => {
    expect(renderPicks({ authLoading: false, isAuthenticated: true, viewerId: 'climber-1' }).args?.[1]).toEqual({
      enabled: true,
      viewerId: 'climber-1',
    });
    expect(renderPicks({ authLoading: false, isAuthenticated: false, viewerId: undefined }).args?.[1]).toEqual({
      enabled: true,
      viewerId: null,
    });
  });

  it('pull-to-refresh reads only when the read may run', () => {
    refetch.mockClear();
    renderPicks({ authLoading: true, isAuthenticated: false, viewerId: undefined }).refresh();
    renderPicks({ authLoading: false, isAuthenticated: false, viewerId: undefined }, true).refresh();
    expect(refetch).not.toHaveBeenCalled();
    renderPicks({ authLoading: false, isAuthenticated: true, viewerId: 'climber-1' }).refresh();
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
