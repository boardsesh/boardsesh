// @vitest-environment jsdom
// A tick inside a Logbook session card keeps the grade it was logged with. The
// climb row's live grade leaf reads today's community stats and the viewer's
// own grade, so the session tick row hands it leaves bound to the ascent. The
// ClimbListItemContent stand-in below mounts the row's leaves when it gets
// them and otherwise a live leaf that calls `useMyGrade` and the stats store,
// so a row that stops passing its leaves fails both checks.
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { render, screen } from '@testing-library/react';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const liveReads = vi.hoisted(() => ({ useMyGrade: vi.fn(), useEffectiveClimbStats: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
const rowText = vi.hoisted(() => ({ social: null as string | null, fallback: null as unknown }));
vi.mock('../../../climb-videos/use-row-social', () => ({ useRowSocial: () => rowText.social }));
const rowVideos = vi.hoisted(() => ({ asked: null as unknown }));
vi.mock('../../../climb-videos/use-row-videos', () => ({
  useRowVideos: (_ascent: unknown, whose: unknown) => {
    rowVideos.asked = whose;
    return null;
  },
}));
vi.mock('../../../climb-videos/LogVideoThumb', () => import('../../../../../test/log-videos-stub'));
vi.mock('../../../../hooks/use-my-grade', () => ({
  useMyGrade: (...args: unknown[]) => {
    liveReads.useMyGrade(...args);
    return { status: 'set', difficultyId: 26, climbedAt: null };
  },
}));
vi.mock('@boardsesh/board-react', () => ({
  useEffectiveClimbStats: (...args: unknown[]) => {
    liveReads.useEffectiveClimbStats(...args);
    return { ascensionistCount: 99, qualityAverage: '3', difficulty: '6a/V3' };
  },
}));

vi.mock('../../../ClimbListItemContent', async () => {
  const { useMyGrade } = await import('../../../../hooks/use-my-grade');
  const { useEffectiveClimbStats } = await import('@boardsesh/board-react');
  type Leaf = ComponentType<Record<string, unknown>>;
  const LiveLeaf = ({ climbUuid }: { climbUuid?: string }) => {
    useMyGrade(climbUuid ?? '', 40, {});
    useEffectiveClimbStats('kilter', 1, climbUuid ?? '', 40, {});
    return createElement('span', { 'data-testid': 'live-leaf' }, 'V8');
  };
  return {
    ClimbGradeView: ({ label, isProject }: { label: string; isProject: boolean }) =>
      createElement('span', { 'data-testid': 'grade' }, isProject ? 'project' : label),
    ClimbSubtitleView: ({ communityGrade }: { communityGrade: string | null }) =>
      createElement('span', { 'data-testid': 'community-grade' }, communityGrade ?? ''),
    ClimbListItemContent: ({
      climb,
      leaves,
      subtitleDetailParts,
      subtitleWhole,
    }: {
      subtitleDetailParts: string[];
      subtitleWhole?: string | null;
      climb: { uuid: string };
      leaves?: { Grade?: Leaf; Subtitle?: Leaf };
    }) => {
      const Grade = leaves?.Grade ?? (LiveLeaf as Leaf);
      const Subtitle = leaves?.Subtitle ?? (LiveLeaf as Leaf);
      return createElement(
        'div',
        null,
        createElement('span', { 'data-testid': 'details' }, subtitleDetailParts.join(' · ')),
        createElement('span', { 'data-testid': 'whole' }, subtitleWhole),
        createElement(Grade, { climb, climbUuid: climb.uuid, setAtAngle: null, reserveSetAngleLine: false }),
        createElement(Subtitle, { climbUuid: climb.uuid, place: 'detailLine', showCommunityGrade: true }),
      );
    },
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
// A stand-in scale: difficulty ids to the V labels the climber's format shows.
const V_BY_ID: Record<number, string> = { 20: 'V5', 22: 'V6', 26: 'V8' };
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({
    formatGrade: (grade: string | null | undefined) => grade?.split('/').pop() ?? null,
    formatGradeByDifficultyId: (difficulty: number | null | undefined) =>
      difficulty == null ? null : (V_BY_ID[difficulty] ?? null),
  }),
}));
vi.mock('../../../../lib/playlists/board-details-for-playlist', () => ({
  renderBoardToPlaylistConfig: () => ({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: [1, 20] }),
}));
// Its view is only layout, and pulls in react-native itself.
vi.mock('../../../climb-later/ClimbLaterBookmarkView', () => ({
  RowWithBookmark: () => null,
  rowBodyBeforeBookmark: {},
}));
vi.mock('../../../climb-later/ClimbLaterBookmark', () => import('../../../../../test/climb-later-bookmark-stub'));
vi.mock('../../../climb-actions/ClimbActionsMenu', () => ({ useClimbMenu: () => ({ rows: [] }) }));
vi.mock('../../LogbookSwipeShell', () => ({
  LogbookSwipeShell: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../session/SessionHistoryRowView', () => ({
  SessionHistoryRowView: ({
    climbContent,
    fallback,
    wrap,
  }: {
    climbContent?: ReactNode;
    fallback: { subtitle: string; social?: string | null };
    wrap: (children: ReactNode, style: unknown) => ReactNode;
  }) => {
    rowText.fallback = fallback;
    return createElement('div', null, wrap(climbContent ?? createElement('span', null, 'fallback'), null));
  },
}));

vi.mock('../../../attempts/use-log-menu', () => ({ useLogMenu: (menu: unknown) => menu }));
vi.mock('../../../attempts/AttemptEntry', () => ({ LogEntry: () => null }));
import { LogbookSessionTickRow } from '../LogbookSessionTickRow';

function ascent(overrides: Partial<AscentFeedItem> = {}): AscentFeedItem {
  return {
    uuid: 'tick-1',
    climbUuid: 'climb-1',
    climbName: 'Crimp Lord',
    frames: 'p1r12p2r13',
    angle: 40,
    boardType: 'kilter',
    layoutId: 1,
    renderBoard: null,
    status: 'send',
    attemptCount: 3,
    climbedAt: '2025-06-01 18:30:00',
    comment: '',
    isMirror: false,
    isBenchmark: false,
    isNoMatch: false,
    quality: 3,
    difficulty: 22,
    difficultyName: '7a/V6',
    consensusDifficulty: 20,
    consensusDifficultyName: '6c/V5',
    boardseshDifficulty: null,
    boardseshConfidence: null,
    ...overrides,
  } as unknown as AscentFeedItem;
}

function renderRow(item: AscentFeedItem) {
  return render(<LogbookSessionTickRow ascent={item} showTime={false} onActivate={vi.fn()} />);
}

describe('LogbookSessionTickRow grade', () => {
  beforeEach(() => {
    liveReads.useMyGrade.mockClear();
    liveReads.useEffectiveClimbStats.mockClear();
  });

  it('includes the spray wall name in the visible session row', () => {
    renderRow(ascent({ boardType: 'spray', layoutId: 62, boardDisplayName: 'Testmike' }));
    expect(screen.getByTestId('details').textContent).toContain('Spray wall · Testmike · 40°');
  });

  it('shows the grade the ascent was logged with, with the crowd grade beside it', () => {
    renderRow(ascent());
    expect(screen.getByTestId('grade').textContent).toBe('V6');
    expect(screen.getByTestId('community-grade').textContent).toBe('V5');
    expect(screen.queryByTestId('live-leaf')).toBeNull();
  });

  it("never reads the viewer's own grade or the live stats store", () => {
    renderRow(ascent());
    expect(liveReads.useMyGrade).not.toHaveBeenCalled();
    expect(liveReads.useEffectiveClimbStats).not.toHaveBeenCalled();
  });

  it('falls back to the crowd grade the ascent carries when none was logged, with no second token', () => {
    renderRow(ascent({ difficulty: null, difficultyName: null }));
    expect(screen.getByTestId('grade').textContent).toBe('V5');
    expect(screen.getByTestId('community-grade').textContent).toBe('');
  });

  it('says project when the ascent carries no grade at all', () => {
    renderRow(
      ascent({ difficulty: null, difficultyName: null, consensusDifficulty: null, consensusDifficultyName: null }),
    );
    expect(screen.getByTestId('grade').textContent).toBe('project');
  });
});

it('keeps likes and comments off the line that a long note is cut on', () => {
  rowText.social = '2 likes · 1 comment';
  renderRow(ascent({ comment: 'A note that goes on for longer than any phone is wide' }));
  expect(screen.getByTestId('whole').textContent).toBe('2 likes · 1 comment');
  expect(screen.getByTestId('details').textContent).toMatch(/any phone is wide$/);
  expect(screen.getByTestId('details').textContent).not.toContain('likes');
  expect(rowText.fallback).toMatchObject({
    subtitle: expect.not.stringContaining('likes'),
    social: '2 likes · 1 comment',
  });
  rowText.social = null;
});

it('counts the attempts on this phone only for a row that is the climber’s own to edit', () => {
  const row = (onEdit?: () => void) =>
    render(
      <LogbookSessionTickRow
        ascent={ascent()}
        showTime={false}
        onActivate={vi.fn()}
        onEdit={onEdit}
        climberId="kim"
        pictures="all"
      />,
    );
  row();
  expect(rowVideos.asked).toEqual({ isOwn: false, pictures: 'all', climberId: 'kim' });
  row(vi.fn());
  expect(rowVideos.asked).toEqual({ isOwn: true, pictures: 'all', climberId: 'kim' });
});
