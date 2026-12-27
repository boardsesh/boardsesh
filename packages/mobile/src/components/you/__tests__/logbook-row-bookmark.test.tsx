// @vitest-environment jsdom
// The Climb later bookmark on another climber's logbook: both rows (the flat
// one and the one in a session card) and both lists that draw them.
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { fireEvent, render, renderHook } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bookmarkProps } from '../../../../test/climb-later-bookmark-stub';

const shell = vi.hoisted(() => ({ renders: 0 }));
vi.mock('../use-logbook-social', () => import('../../../../test/logbook-social-stub'));
vi.mock('../../climb-videos/use-row-videos', () => import('../../../../test/log-videos-stub'));
vi.mock('../../climb-videos/LogVideoThumb', () => import('../../../../test/log-videos-stub'));
vi.mock('../../climb-videos/use-log-extras', () => import('../../../../test/log-videos-stub'));
vi.mock('../../climb-videos/use-log-videos', () => import('../../../../test/log-videos-stub'));
vi.mock('../../climb-videos/use-play-logbook', () => import('../../../../test/log-videos-stub'));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1, width: 375, height: 800 }),
}));
const translation = { t: (key: string) => key, i18n: { language: 'en-US' } };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: {},
    brandColors: { success: '#0a7' },
    chartColors: {},
    textStyles: { title3: { fontSize: 20 }, caption2: { fontSize: 11 } },
  }),
}));
vi.mock('../../climb-later/ClimbLaterBookmark', () => import('../../../../test/climb-later-bookmark-stub'));
vi.mock('../../attempts/use-log-menu', () => ({ useLogMenu: (menu: unknown) => menu }));
vi.mock('../../attempts/AttemptEntry', () => ({ LogEntry: () => <div data-testid="private-attempts" /> }));
vi.mock('../../climb-actions/ClimbActionsMenu', () => ({ useClimbMenu: () => ({ rows: [] }) }));
vi.mock('../LogbookSwipeShell', () => ({
  LogbookSwipeShell: ({
    ascent,
    onActivate,
    children,
  }: {
    ascent: AscentFeedItem;
    onActivate: (item: AscentFeedItem) => void;
    children?: ReactNode;
  }) => {
    shell.renders += 1;
    return (
      <div data-testid="press-area" onClick={() => onActivate(ascent)}>
        {children}
      </div>
    );
  },
}));
vi.mock('../../Icon', () => ({ Icon: () => <i /> }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => null }));
vi.mock('../../ClimbListItemContent', () => ({
  ClimbListItemContent: () => <div />,
  ClimbGradeView: () => null,
  ClimbSubtitleView: () => null,
}));
vi.mock('../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V4', formatGradeByDifficultyId: () => 'V4' }),
}));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ renderBoardToPlaylistConfig: () => null }));

// What the two lists need besides their rows.
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => vi.fn() }));
vi.mock('../use-logbook-entry-actions', () => ({ useLogbookEntryActions: () => ({ handleEdit: vi.fn() }) }));
vi.mock('../LogbookDayDivider', () => ({ LogbookDayDivider: () => null, LogbookWallSubDivider: () => null }));
vi.mock('../LogbookGradeReminder', () => ({ LogbookGradeReminder: () => null }));
vi.mock('../LogbookEditSheet', () => ({ LogbookEditSheet: () => null }));
vi.mock('../LogbookEntryChooserSheet', () => ({ LogbookEntryChooserSheet: () => null }));
vi.mock('../LogbookFilterSheet', () => ({ LogbookFilterSheet: () => null }));
vi.mock('../../session/workout/use-session-workout-view', () => ({ useSessionWorkoutHeadlines: () => new Map() }));
vi.mock('../logbook-sessions/logbook-controls-slot', () => ({ LogbookControlsSlot: () => null }));
vi.mock('../logbook-sessions/LogbookSessionHeader', () => ({ LogbookSessionHeader: () => null }));
vi.mock('../logbook-sessions/LogbookSessionSummary', () => ({ LogbookSessionSummary: () => null }));
vi.mock('../logbook-sessions/LogbookSessionCardCell', () => ({
  LogbookSessionCardCell: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../logbook-sessions/use-logbook-session-actions', () => ({ useLogbookSessionActions: () => ({}) }));

import { LogbookRow } from '../LogbookRow';
import { LogbookSessionTickRow } from '../logbook-sessions/LogbookSessionTickRow';
import { useLogbookSessionList } from '../logbook-sessions/use-logbook-session-list';
import { useLogbookList } from '../use-logbook-list';

const ascent = {
  uuid: 'tick-1',
  climbUuid: 'climb-1',
  climbName: 'Left Hand First',
  frames: 'p1r12',
  angle: 35,
  boardType: 'kilter',
  layoutId: 1,
  status: 'send',
  attemptCount: 3,
  climbedAt: '2026-06-01 18:30:00',
  isMirror: true,
} as unknown as AscentFeedItem;

const onActivate = vi.fn();
const onOpenActions = () => ({ climb: {} }) as never;
type RowOptions = { canSaveForLater?: boolean; climberId?: string; onOpenActions?: typeof onOpenActions };
const surfaces = [
  ['the flat row', (options: RowOptions) => <LogbookRow ascent={ascent} onActivate={onActivate} {...options} />],
  [
    'the row in a session card',
    (options: RowOptions) => (
      <LogbookSessionTickRow ascent={ascent} showTime={false} onActivate={onActivate} {...options} />
    ),
  ],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  shell.renders = 0;
});

describe.each(surfaces)('%s', (_name, row) => {
  it('saves the climb as that climber did it, and the menu speaks for the bookmark', () => {
    const { getByTestId } = render(row({ canSaveForLater: true, climberId: 'someone', onOpenActions }));
    expect(bookmarkProps(getByTestId('bookmark'))).toEqual({
      target: { boardType: 'kilter', climbUuid: 'climb-1', angle: 35, isMirror: true },
      source: 'logbook',
      climbName: 'Left Hand First',
      climberId: 'someone',
      isOffered: true,
      hasMenu: true,
    });
  });

  it('gives the bookmark words of its own when the climb has no menu', () => {
    const { getByTestId } = render(row({ canSaveForLater: true }));
    expect(bookmarkProps(getByTestId('bookmark'))).toMatchObject({ hasMenu: false });
  });

  it('has the bookmark beside the press area, so a tap on it never opens the climb', () => {
    const { getByTestId } = render(row({ canSaveForLater: true, onOpenActions }));
    expect(getByTestId('press-area').contains(getByTestId('bookmark'))).toBe(false);
    fireEvent.click(getByTestId('bookmark'));
    expect(onActivate).not.toHaveBeenCalled();
    fireEvent.click(getByTestId('press-area'));
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(ascent);
  });

  it('has none in your own logbook', () => {
    expect(render(row({ onOpenActions })).queryByTestId('bookmark')).toBeNull();
  });

  it('stays memoised', () => {
    const { rerender } = render(row({ canSaveForLater: true, onOpenActions }));
    rerender(row({ canSaveForLater: true, onOpenActions }));
    expect(shell.renders).toBe(1);
  });
});

describe('the lists', () => {
  const flat = (viewerIsOwner: boolean) => {
    const options = {
      userId: 'someone',
      viewerIsOwner,
      logbookFilters: {},
      surfaces: {},
      logbookFeed: { feed: {}, entryRows: [] },
      gradeScale: {},
      boardOptions: [],
    } as unknown as Parameters<typeof useLogbookList>[0];
    const { result } = renderHook(() => useLogbookList(options));
    return result.current.renderItem({ item: { type: 'entry', item: ascent } as never });
  };
  const inSessions = (viewerIsOwner: boolean, cardPosition: string | null) => {
    const options = {
      userId: 'someone',
      viewerIsOwner,
      logbookFeed: { listRows: [], viewOptions: {}, sessionIdPages: [], sessionMode: false },
      entryHandlers: { onActivate, onOpenActions, onEdit: viewerIsOwner ? vi.fn() : undefined },
      fontScale: 1,
    } as unknown as Parameters<typeof useLogbookSessionList>[0];
    const { result } = renderHook(() => useLogbookSessionList(options));
    return result.current.renderItem({ item: { type: 'entry', item: ascent, cardPosition } } as never);
  };
  const lists: readonly (readonly [string, (viewerIsOwner: boolean) => ReactNode])[] = [
    ['the flat list', flat],
    ['a session card', (viewerIsOwner) => inSessions(viewerIsOwner, 'only')],
    ['a row outside a session', (viewerIsOwner) => inSessions(viewerIsOwner, null)],
  ];

  it.each(lists)("offers it on someone else's logbook and never on your own: %s", (_name, draw) => {
    const { queryByTestId, rerender } = render(draw(false) as ReactElement);
    // Whose logbook it is goes along: the flag can be wrong while your own profile loads.
    expect(bookmarkProps(queryByTestId('bookmark') as Element)).toMatchObject({ climberId: 'someone' });
    expect(queryByTestId('private-attempts')).toBeNull();
    rerender(draw(true) as ReactElement);
    expect(queryByTestId('press-area')).not.toBeNull();
    expect(queryByTestId('private-attempts')).not.toBeNull();
    expect(queryByTestId('bookmark')).toBeNull();
  });
});
