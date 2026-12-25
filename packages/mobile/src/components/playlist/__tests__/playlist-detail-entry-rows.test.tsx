// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/queue';
import type { PlaylistDetailViewProps, PlaylistEntryRows } from '../playlist-detail-types';

// Climb later's rows: every saved climb is live, whatever board it is on, says
// what its row adds, and can be taken off. The list's own drawing is stubbed.

type RowProps = {
  climb: Climb;
  unsupported?: boolean;
  detailText?: string;
  showMoreButton?: boolean;
  onOpenActions?: (climb: Climb) => void;
};
const captured = vi.hoisted(() => ({ rows: [] as RowProps[], getClimbActions: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ back: vi.fn() }),
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key),
  }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-end-reached-while-focused', () => ({
  useEndReachedWhileFocused: (onEnd: () => void) => onEnd,
}));
vi.mock('../../../hooks/use-typography-styles', () => ({ useTypographyStyles: () => ({}) }));
vi.mock('../../../lib/climb-row-display-preference', () => ({
  useClimbRowDisplay: () => ({}),
  useClimbRowField: () => false,
}));
vi.mock('../../../lib/climb-to-queue-item', () => ({ climbToQueueItem: vi.fn() }));
vi.mock('../../../lib/playlists/playlist-climb-render-board', () => ({
  getPlaylistRenderBoardTarget: () => null,
  resolvePlaylistClimbRenderBoard: (climb: Climb) =>
    climb.uuid === 'undrawable'
      ? null
      : {
          renderBoard: { boardName: climb.boardType, layoutId: 1, sizeId: 1, setIds: '1', angle: climb.angle },
          fit: climb.boardType === 'kilter' ? 'exact' : 'incompatible',
          incompatible: climb.boardType !== 'kilter',
        },
}));
vi.mock('../../../providers/climb-progress-provider', () => ({
  ClimbProgressProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ getClimbActions: captured.getClimbActions, openAddToPlaylist: vi.fn() }),
}));
vi.mock('../../../providers/queue-provider', () => ({ useQueueActions: () => ({ playNext: vi.fn() }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, opacity: { disabled: 0.5 }, textStyles: {} }),
}));
vi.mock('../../ActiveAwareClimbListRow', () => ({
  ActiveAwareClimbListRow: (props: RowProps) => {
    captured.rows.push(props);
    return createElement('button', { onClick: () => props.onOpenActions?.(props.climb) }, props.climb.name);
  },
}));
vi.mock('../../ClimbListRow', () => ({ ClimbListRow: () => null }));
vi.mock('../../ClimbListRowSkeleton', () => ({ ClimbListRowSkeleton: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ onPress, accessibilityLabel }: { onPress: () => void; accessibilityLabel: string }) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }),
}));
vi.mock('../../climb-list-thumbnail-metrics', () => ({ useClimbListThumbnailSize: () => ({ width: 76, height: 96 }) }));
vi.mock('../../climb-row-layout', () => ({
  climbRowReorderHeight: () => 96,
  climbRowSeparatorInset: () => 0,
  DEFAULT_CLIMB_ROW_SURFACE: {},
}));
vi.mock('../PlaylistEditClimbRow', () => ({ PlaylistEditClimbRow: () => null }));
vi.mock('../playlist-detail-styles', () => ({ createStyles: () => ({}) }));
vi.mock('../use-playlist-drag', () => ({ usePlaylistDrag: () => ({ dragControls: {}, isDragging: false }) }));
vi.mock('../PlaylistDetailPresentation', () => ({
  PlaylistDetailPresentation: ({
    climbs,
    renderItem,
  }: {
    climbs: Climb[];
    renderItem: (info: { item: Climb; index: number }) => ReactNode;
  }) =>
    createElement(
      'div',
      null,
      climbs.map((item, index) => createElement('div', { key: item.uuid }, renderItem({ item, index }))),
    ),
}));

import { PlaylistDetailView } from '../PlaylistDetailView';

const climb = (uuid: string, boardType: string) =>
  ({ uuid, name: uuid, boardType, layoutId: 1, angle: 25 }) as unknown as Climb;
const CLIMBS = [climb('mine', 'kilter'), climb('elsewhere', 'tension'), climb('undrawable', 'tension')];

function show(entryRows?: PlaylistEntryRows) {
  const props = {
    hero: { name: 'Climb later', climbCount: 3 },
    climbs: CLIMBS,
    renderBoard: { boardName: 'kilter', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 },
    onActivateClimb: vi.fn(),
    fetchNextPage: vi.fn(),
    entryRows,
  } as unknown as PlaylistDetailViewProps;
  return render(<PlaylistDetailView {...props} />);
}

beforeEach(() => {
  captured.rows = [];
  captured.getClimbActions.mockReset();
});

describe('rows of a list that keeps its own entries', () => {
  const entryRows = () => ({
    detailText: vi.fn<PlaylistEntryRows['detailText']>((_climb, { fits }) => (fits ? undefined : 'Tension · 25°')),
    onRemove: vi.fn<PlaylistEntryRows['onRemove']>(),
  });

  it('are live on every board, with their line and their own menu button', () => {
    show(entryRows());
    expect(
      captured.rows.map(({ climb: { uuid }, unsupported, detailText, showMoreButton }) => [
        uuid,
        unsupported,
        detailText,
        showMoreButton,
      ]),
    ).toEqual([
      ['mine', false, undefined, true],
      ['elsewhere', false, 'Tension · 25°', true],
    ]);
  });

  it('offer to take the climb off from the menu', () => {
    const rows = entryRows();
    const { getByText } = show(rows);
    fireEvent.click(getByText('elsewhere'));
    const [, , entryActions] = captured.getClimbActions.mock.calls[0];
    entryActions.onRemoveFromClimbLater();
    expect(rows.onRemove).toHaveBeenCalledExactlyOnceWith(CLIMBS[1]);
  });

  it('can take off a climb the phone cannot draw, which has no menu', () => {
    const rows = entryRows();
    const { getByLabelText } = show(rows);
    fireEvent.click(getByLabelText('editClimbs.removeAria:undrawable'));
    expect(rows.onRemove).toHaveBeenCalledExactlyOnceWith(CLIMBS[2]);
  });

  it('changes nothing on any other list', () => {
    const { getByText, queryByLabelText } = show();
    expect(
      captured.rows.map(({ unsupported, detailText, showMoreButton }) => [unsupported, detailText, showMoreButton]),
    ).toEqual([
      [false, undefined, false],
      [true, undefined, false],
    ]);
    expect(queryByLabelText('editClimbs.removeAria:undrawable')).toBeNull();
    fireEvent.click(getByText('mine'));
    expect(captured.getClimbActions.mock.calls[0][2]).toBeUndefined();
  });
});
