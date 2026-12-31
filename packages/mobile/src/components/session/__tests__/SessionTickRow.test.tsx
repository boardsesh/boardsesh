// @vitest-environment jsdom
vi.mock('../../climb-actions/ClimbActionsPressable', () => import('../../../../test/climb-menu-stub'));
vi.mock('../../../lib/climb-later/climb-later-session', () => ({
  isClimbLaterViewer: (userId: string) => userId === viewer.id,
}));
vi.mock('../../climb-later/ClimbLaterBookmark', () => import('../../../../test/climb-later-bookmark-stub'));
import { createElement, type ComponentType, type ReactNode } from 'react';
import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatProjectGrade } from '@boardsesh/play-view';
import type { Climb, SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import type { ClimbRowGradeLeafProps } from '../../ClimbListItemContent';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import { bookmarkProps } from '../../../../test/climb-later-bookmark-stub';
import { climbMenuTestState } from '../../../../test/climb-menu-stub';

// Capture what ClimbListItemContent receives so we can assert primarySubtitleOverride.
const mockClimbListItemContent = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const liveStats = vi.hoisted(() => ({ hasCanonical: false, ascensionistCount: 0, difficulty: 'V5' }));
vi.mock('@boardsesh/board-react', () => ({ useEffectiveClimbStats: () => liveStats }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i', null) }));
vi.mock('../../ListRow', () => ({
  ListRow: ({
    onPress,
    trailing,
    accessibilityLabel,
    title,
  }: {
    onPress?: () => void;
    trailing?: ReactNode;
    accessibilityLabel?: string;
    title: string;
  }) =>
    createElement(
      'div',
      { 'data-testid': 'list-row', onClick: onPress, 'aria-label': accessibilityLabel ?? title },
      trailing,
    ),
}));
// PressableAvatar wraps Avatar + PressableSurface and imports expo-router. Mocking
// it prevents Rolldown from traversing into those packages during static analysis.
vi.mock('../../PressableAvatar', () => ({
  PressableAvatar: () => createElement('span', { 'data-testid': 'avatar' }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    onLongPress,
    accessibilityActions,
    onAccessibilityAction,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    onLongPress?: () => void;
    accessibilityActions?: { name: string; label: string }[];
    onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
  }) =>
    createElement(
      'div',
      {
        onClick: onPress,
        'data-testid': 'tick-press',
        'data-action-label': accessibilityActions?.map((action) => action.label).join('|'),
        // jsdom has no long press: contextmenu is the gesture, doubleclick the screen-reader action.
        onContextMenu: onLongPress,
        onDoubleClick: () =>
          onAccessibilityAction?.({ nativeEvent: { actionName: accessibilityActions?.[0]?.name ?? '' } }),
      },
      children,
    ),
}));
// PressableSurface statically imports `react-native-reanimated` and
// `../theme/animations`. Rolldown traverses mocked modules' import graphs, so
// we must also mock these to prevent parse errors in CI's module worker.
vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    createAnimatedComponent: (C: unknown) => C,
  },
  createAnimatedComponent: (C: unknown) => C,
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: unknown) => ({ value: v }),
  withSpring: (v: unknown) => v,
  withTiming: (v: unknown) => v,
  runOnJS:
    (fn: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(...args),
}));
vi.mock('../../../theme/animations', () => ({
  springs: { snappy: {}, interactive: {}, gentle: {}, bouncy: {} },
  timing: { instant: 50, fast: 150, normal: 250, slow: 350 },
  motionByVariant: { liquidGlass: {}, material: {} },
}));
vi.mock('../../ClimbListItemContent', () => ({
  ClimbGradeView: ({ label, isProject }: { label: string; isProject: boolean }) => (
    <span data-testid="tick-grade">{isProject ? formatProjectGrade('Project', label) : label}</span>
  ),
  LiveClimbSubtitle: ({ showCommunityGrade, setAtAngle }: { showCommunityGrade: boolean; setAtAngle: number | null }) =>
    showCommunityGrade || setAtAngle != null ? <span>viewer grade</span> : <span>live sends</span>,
  ClimbListItemContent: (
    props: {
      leaves?: {
        Grade: ComponentType<ClimbRowGradeLeafProps>;
        Subtitle: ComponentType<{ showCommunityGrade: boolean; setAtAngle: number }>;
      };
      primarySubtitleOverride?: string | null;
    } & Pick<ClimbRowGradeLeafProps, 'climb' | 'boardName' | 'layoutId' | 'angle'>,
  ) => {
    mockClimbListItemContent(props);
    const Grade = props.leaves?.Grade;
    const Subtitle = props.leaves?.Subtitle;
    return (
      <div data-testid="climb-content">
        {Grade ? (
          <Grade {...props} setAtAngle={null} reserveSetAngleLine={false} hasComputedDetailLine={false} />
        ) : (
          <span>live V5</span>
        )}
        {props.primarySubtitleOverride === undefined && Subtitle ? (
          <Subtitle showCommunityGrade setAtAngle={30} />
        ) : null}
      </div>
    );
  },
}));
// ClimbListItemContent imports ClimbListThumbnail, which transitively imports
// expo-file-system and expo-image (native packages whose untransformed TS
// source throws `SyntaxError: Unexpected token 'typeof'` in Vitest's worker).
// Mocking ClimbListThumbnail stops Rolldown from traversing into those packages.
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: () => null,
}));
vi.mock('../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => true }));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => 'now' }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({
    formatGrade: (g: string) => g,
    formatGradeByDifficultyId: (difficulty: number | null) => (difficulty === 22 ? 'V6' : null),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: {
      secondaryBackground: '#fff',
      separator: '#ccc',
    },
    chartColors: { secondaryLabel: '#5B5563' },
    brandColors: { warning: '#fa0', success: '#0a0' },
  }),
}));
vi.mock('../../../theme/colors', () => ({
  brandColors: { warning: '#fa0', success: '#0a0' },
  withAlpha: (c: string) => c,
}));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: { systemGray: '#888', white: '#fff' } }));
vi.mock('../../../theme/tokens', () => ({
  spacing: { 2: 8, 3: 12 },
  borderRadius: { sm: 4 },
}));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({
  renderBoardToPlaylistConfig: (boardName: string) => ({
    boardName,
    layoutId: 1,
    sizeId: 1,
    setIds: [1],
  }),
}));
vi.mock('../../../lib/session-tick-mapping', () => ({
  sessionTickToClimb: ({ frames }: SessionDetailTick) =>
    frames
      ? {
          uuid: 'climb-1',
          name: 'Test Climb',
          frames: 'some-frames',
          difficulty: 'V4',
          ascensionist_count: 0,
          quality_average: '3.5',
          setter_username: 'setter',
          benchmark_difficulty: null,
          mirrored: false,
          is_no_match: false,
        }
      : null,
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticMedium: () => {} }));
const viewer = vi.hoisted(() => ({ id: 'somebody' }));
const getClimbActions = vi.hoisted(() => vi.fn((climb: Climb, boardConfig: BoardConfig) => ({ climb, boardConfig })));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ getClimbActions }) }));
vi.mock('../../../lib/tick-to-climb', () => ({
  tickToClimb: ({ frames }: SessionDetailTick) => (frames ? { uuid: 'climb-1' } : null),
}));

import { SessionTickRow } from '../SessionTickRow';
import { SessionHistoryRow } from '../../session-screen/in-session/SessionHistoryRow';

function tick(overrides: Partial<SessionDetailTick> = {}): SessionDetailTick {
  return {
    uuid: 'tick-1',
    userId: 'user-1',
    climbUuid: 'climb-1',
    climbName: 'Test Climb',
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    status: 'send',
    attemptCount: 1,
    difficulty: 12,
    difficultyName: 'V4',
    quality: null,
    isMirror: false,
    isBenchmark: false,
    isNoMatch: false,
    comment: null,
    frames: 'some-frames',
    setterUsername: 'setter',
    climbedAt: '2026-06-15T10:00:00.000Z',
    upvotes: 0,
    totalAttempts: 1,
    betaLinks: [],
    ...overrides,
  };
}

function participant(displayName: string): SessionFeedParticipant {
  return { userId: 'user-1', displayName, avatarUrl: null, sends: 1, flashes: 0, attempts: 0 };
}

beforeEach(() => {
  liveStats.hasCanonical = false;
  liveStats.ascensionistCount = 0;
  viewer.id = 'somebody';
  getClimbActions.mockClear();
  climbMenuTestState.commands = [];
  climbMenuTestState.openedRows = null;
  mockClimbListItemContent.mockClear();
});

describe('SessionTickRow — primarySubtitleOverride', () => {
  it('passes null in a solo session to suppress the default subtitle', () => {
    render(
      createElement(SessionTickRow, {
        tick: tick(),
        isMultiUser: false,
        onPress: () => {},
      }),
    );
    expect(mockClimbListItemContent).toHaveBeenCalledWith(expect.objectContaining({ primarySubtitleOverride: null }));
  });

  it('passes the participant display name in a multi-user session', () => {
    render(
      createElement(SessionTickRow, {
        tick: tick(),
        isMultiUser: true,
        participant: participant('Cata'),
        onPress: () => {},
      }),
    );
    expect(mockClimbListItemContent).toHaveBeenCalledWith(expect.objectContaining({ primarySubtitleOverride: 'Cata' }));
  });

  it('passes null in multi-user when participant is absent (suppresses double-setter)', () => {
    render(
      createElement(SessionTickRow, {
        tick: tick(),
        isMultiUser: true,
        participant: undefined,
        onPress: () => {},
      }),
    );
    expect(mockClimbListItemContent).toHaveBeenCalledWith(expect.objectContaining({ primarySubtitleOverride: null }));
  });

  it('passes null when participant displayName is null (suppresses double-setter)', () => {
    render(
      createElement(SessionTickRow, {
        tick: tick(),
        isMultiUser: true,
        participant: { userId: 'user-1', displayName: null, avatarUrl: null, sends: 1, flashes: 0, attempts: 0 },
        onPress: () => {},
      }),
    );
    expect(mockClimbListItemContent).toHaveBeenCalledWith(expect.objectContaining({ primarySubtitleOverride: null }));
  });
});

describe('SessionTickRow — native climb commands', () => {
  it('hands over the log on a row of their own, for a video of it, and on nobody else’s', () => {
    viewer.id = 'user-1';
    render(createElement(SessionTickRow, { tick: tick(), isMultiUser: true, onPress: () => {} }));
    render(createElement(SessionTickRow, { tick: tick({ userId: 'user-2' }), isMultiUser: true, onPress: () => {} }));
    const extras = getClimbActions.mock.calls.map((asked: unknown[]) => asked[2]);
    expect(extras).toEqual([{ logUuids: ['tick-1'] }, undefined]);
  });

  it('pins the tick board and angle for native long press and direct screen-reader commands', () => {
    const onPress = vi.fn();
    const { container } = render(
      createElement(SessionTickRow, {
        tick: tick({ angle: 37 }),
        isMultiUser: false,
        onPress,
      }),
    );
    const row = container.querySelector('[data-climb-actions-body]')!;
    const boardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 1, setIds: '1', angle: 37 };
    expect(getClimbActions).toHaveBeenCalledExactlyOnceWith({ uuid: 'climb-1' }, boardConfig, undefined);
    expect(row.getAttribute('data-action-label')).toBe('Share');
    fireEvent.contextMenu(row);
    expect(climbMenuTestState.openedRows?.map((action) => action.id)).toEqual(['share']);
    expect(climbMenuTestState.commands).toEqual([]);
    expect(onPress).not.toHaveBeenCalled();
    fireEvent.doubleClick(row);
    expect(climbMenuTestState.commands).toEqual([{ id: 'share', target: { climb: { uuid: 'climb-1' }, boardConfig } }]);
    expect(getClimbActions).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('retains the row primary action independently of the native menu', () => {
    const onPress = vi.fn();
    const tickEntry = tick();
    const { container } = render(createElement(SessionTickRow, { tick: tickEntry, isMultiUser: false, onPress }));
    fireEvent.click(container.querySelector('[data-climb-actions-body]')!);
    expect(onPress).toHaveBeenCalledExactlyOnceWith(tickEntry);
    expect(climbMenuTestState.commands).toEqual([]);
  });
});

describe('SessionTickRow — Climb later', () => {
  it('saves the climb as that climber did it, and keeps the place on your rows of a shared session', () => {
    const { getByTestId, rerender } = render(
      createElement(SessionTickRow, { tick: tick({ angle: 37, isMirror: true }), isMultiUser: true, onPress: vi.fn() }),
    );
    expect(bookmarkProps(getByTestId('bookmark'))).toEqual({
      target: { boardType: 'kilter', climbUuid: 'climb-1', angle: 37, isMirror: true },
      source: 'session',
      climbName: 'Test Climb',
      climberId: 'user-1',
      isMixed: true,
      hasMenu: true,
    });
    rerender(createElement(SessionTickRow, { tick: tick(), isMultiUser: false, onPress: vi.fn() }));
    expect(bookmarkProps(getByTestId('bookmark'))).toMatchObject({ isMixed: false });
  });

  it('reads the bookmark out on a climb that has no menu', () => {
    const { getByTestId } = render(
      createElement(SessionTickRow, { tick: tick({ frames: null }), isMultiUser: false, onPress: vi.fn() }),
    );
    expect(getByTestId('list-row')).toBeDefined();
    expect(bookmarkProps(getByTestId('bookmark'))).toMatchObject({ hasMenu: false });
  });

  it('has the bookmark beside its press area, so a tap on it never opens the climb', () => {
    const onPress = vi.fn();
    const { container, getByTestId } = render(
      createElement(SessionTickRow, { tick: tick(), isMultiUser: false, onPress }),
    );
    const bookmark = getByTestId('bookmark');
    expect(container.querySelector('[data-climb-actions-body]')?.contains(bookmark)).toBe(false);
    expect(container.querySelector('[data-native-climb-menu]')?.contains(bookmark)).toBe(false);
    fireEvent.click(bookmark);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe.each(['Session', 'Session detail'])('%s grade', (surface) => {
  function row(entry: SessionDetailTick) {
    return surface === 'Session' ? (
      <SessionHistoryRow tick={entry} status={entry.status === 'attempt' ? 'attempt' : 'send'} onPress={vi.fn()} />
    ) : (
      <SessionTickRow tick={entry} isMultiUser onPress={vi.fn()} />
    );
  }

  it('announces the tick grade once with or without a thumbnail, omitting it when absent', () => {
    const entry = tick({ difficulty: 22, difficultyName: '7a/V6', boardseshDifficulty: 25 });
    const { getByTestId, rerender } = render(row(entry));
    const label = surface === 'Session' ? 'mobile.session.historyRowAria' : 'Test Climb';
    expect.soft(getByTestId('climb-actions-body').getAttribute('aria-label')).toBe(`${label}, V6`);
    rerender(row({ ...entry, frames: null }));
    const fallback = surface === 'Session' ? 'climb-actions-body' : 'list-row';
    expect(getByTestId(fallback).getAttribute('aria-label')).toBe(`${label}, V6`);
    rerender(row(tick({ difficulty: null, difficultyName: null })));
    expect(getByTestId('climb-actions-body').getAttribute('aria-label')).toBe(label);
  });

  it.each(['user-1', 'crewmate'])('keeps the grade logged by %s with or without a thumbnail', (userId) => {
    viewer.id = 'user-1';
    const entry = tick({ userId, difficulty: 22, difficultyName: '7a/V6', boardseshDifficulty: 25 });
    const { getByText, queryByText, rerender } = render(row(entry));
    expect(getByText('V6')).toBeDefined();
    expect(queryByText('viewer grade')).toBeNull();
    if (surface === 'Session') {
      expect(getByText('live sends')).toBeDefined();
    }
    rerender(row({ ...entry, frames: null }));
    expect(getByText('V6')).toBeDefined();
  });

  it('uses a trusted Boardsesh fallback only when the tick has no grade', () => {
    const entry = tick({
      difficulty: null,
      difficultyName: null,
      boardseshDifficulty: 22,
      boardseshConfidence: 'high',
    });
    const { getByText, getByTestId, rerender } = render(row(entry));
    expect(getByText('V6')).toBeDefined();
    rerender(row({ ...entry, boardseshConfidence: 'setter_only' }));
    expect(getByTestId('tick-grade').textContent).toBe('');
  });

  it('marks a graded Spraywall attempt only while the live count confirms zero sends', () => {
    const entry = tick({ boardType: 'spray', status: 'attempt', difficulty: 22, difficultyName: '7a/V6' });
    const { getByTestId, rerender } = render(row(entry));
    expect(getByTestId('tick-grade').textContent).toBe('V6');
    liveStats.hasCanonical = true;
    rerender(row({ ...entry }));
    expect(getByTestId('tick-grade').textContent).toBe('Project · V6');
    liveStats.ascensionistCount = 1;
    rerender(row({ ...entry }));
    expect(getByTestId('tick-grade').textContent).toBe('V6');
  });

  it('leaves a sent MoonBoard climb without a grade or project label', () => {
    liveStats.hasCanonical = true;
    liveStats.ascensionistCount = 2;
    const entry = tick({ boardType: 'moonboard', angle: 25, difficulty: null, difficultyName: null });
    const { getByTestId } = render(row(entry));
    expect(getByTestId('tick-grade').textContent).toBe('');
  });
});
