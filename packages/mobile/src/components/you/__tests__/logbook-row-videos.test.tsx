// @vitest-environment jsdom
// The whole row, its swipe shell and the picture on it. The list, the gestures' own rules and what the picture
// looks like have suites of their own.
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogVideos } from '../../../lib/climb-videos/log-videos';

type Tap = { block?: unknown; onActivate: () => void };
type RowProps = { accessibilityLabel: string; accessibilityActions: { name: string; label?: string }[] };
const { phone, openLogVideos } = vi.hoisted(() => ({
  phone: { videos: null as unknown, taps: [] as Tap[], row: null as unknown, perform: (_name: string) => {} },
  openLogVideos: vi.fn(),
}));
vi.mock('react-native', async () => {
  const { reactNative, Box } = await import('../../video-post/__tests__/fake-native');
  return {
    ...reactNative,
    View: (props: React.ComponentProps<typeof Box>) => {
      if (props.accessibilityActions) {
        phone.row = props;
        phone.perform = (actionName) => props.onAccessibilityAction?.({ nativeEvent: { actionName } });
      }
      return <Box {...props} accessibilityActions={undefined} onAccessibilityAction={undefined} />;
    },
  };
});
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
  runOnJS: (run: () => void) => run,
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedStyle: () => ({}),
  useAnimatedReaction: () => {},
  interpolate: () => 0,
  Extrapolation: { CLAMP: 'clamp' },
}));
vi.mock('react-native-gesture-handler', () => ({
  useTapGesture: (config: Tap) => {
    phone.taps.push(config);
    return config;
  },
  usePanGesture: () => ({}),
  useManualGesture: () => ({}),
  useLongPressGesture: () => ({}),
  useExclusiveGestures: () => ({}),
  useSimultaneousGestures: () => ({}),
  GestureStateManager: {},
  GestureDetector: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (grade: string | null) => grade, formatGradeByDifficultyId: () => null }),
}));
vi.mock('../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({
  renderBoardToPlaylistConfig: () => ({ boardName: 'kilter' }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticMedium: vi.fn(), hapticLight: vi.fn() }));
vi.mock('../../climb-later/ClimbLaterBookmark', () => import('../../../../test/climb-later-bookmark-stub'));
vi.mock('../../climb-actions/ClimbActionsMenu', () => ({
  useClimbMenu: () => ({ rows: [], menuKey: '', accessibilityActions: [], onAccessibilityAction: vi.fn() }),
}));
vi.mock('../../climb-actions/ClimbMenu', () => ({ ClimbMenu: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../attempts/use-log-menu', () => ({ useLogMenu: (menu: unknown) => menu }));
vi.mock('../../attempts/AttemptEntry', () => ({ LogEntry: () => null }));
vi.mock('../../climb-videos/use-log-videos', () => ({ useLogbookRowVideos: () => phone.videos }));
vi.mock('../../climb-videos/open-log-videos', () => ({ openLogVideos }));
vi.mock('../../climb-videos/LogVideoPicture', () => ({
  LOG_PICTURE: { width: 36, height: 48 },
  LogVideoPicture: () => <i data-testid="picture" />,
}));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => null }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid={`icon-${name}`} /> }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null, StaticPressableSurface: () => null }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { joinLogVideos } from '../../../lib/climb-videos/log-videos';
import { LogbookRow } from '../LogbookRow';

const ascent = {
  uuid: 'tick-1',
  climbUuid: 'climb-1',
  climbName: 'Test Climb',
  boardType: 'kilter',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  status: 'send',
  attemptCount: 1,
  difficultyName: '6a/V3',
  climbedAt: '2026-06-15T10:00:00.000Z',
  hasBetaVideo: true,
} as unknown as AscentFeedItem;
const onActivate = vi.fn();
const show = (fontScale = 1) =>
  render(
    <LogbookRow
      ascent={ascent}
      onActivate={onActivate}
      onEdit={vi.fn()}
      pictures="all"
      climberId="alex"
      fontScale={fontScale}
    />,
  );
const spoken = () => phone.row as RowProps;
const videos = (): LogVideos | null =>
  joinLogVideos({ rows: [myRow()], isAnswered: true, gone: new Set(), isOwn: true });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { videos: null, taps: [], row: null });
});
afterEach(cleanup);

describe('a logbook row with a video', () => {
  it('opens the video from its picture, and the climb from anywhere else', () => {
    phone.videos = videos();
    show();
    const [row, picture] = phone.taps;
    expect(picture.block).toBe(row);
    act(() => picture.onActivate());
    expect(openLogVideos).toHaveBeenCalledWith(phone.videos, {
      climberId: 'alex',
      project: expect.objectContaining({ climbUuid: 'climb-1', tickUuid: 'tick-1' }),
    });
    expect(onActivate).not.toHaveBeenCalled();
    act(() => row.onActivate());
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(openLogVideos).toHaveBeenCalledTimes(1);
  });

  it('says so with the row, and offers it to a screen reader as an action of the row', () => {
    phone.videos = videos();
    show();
    expect(spoken().accessibilityLabel).toMatch(/, 1 video$/);
    expect(spoken().accessibilityActions).toContainEqual({ name: 'openVideos', label: 'Play video' });
    act(() => phone.perform('openVideos'));
    expect(openLogVideos).toHaveBeenCalledTimes(1);
  });

  it('shows the picture instead of the small video mark', () => {
    show();
    expect(screen.queryByTestId('icon-video.fill')).not.toBeNull();
    cleanup();
    phone.videos = videos();
    show();
    expect(screen.queryByTestId('icon-video.fill')).toBeNull();
  });

  it('puts the picture under the words at large text, where they need the width', () => {
    phone.videos = videos();
    show();
    const isInLine = () =>
      screen.getByTestId('log-videos-in-row').parentElement === screen.getByTestId('logbook-entry-tick-1');
    expect(isInLine()).toBe(true);
    cleanup();
    show(1.5);
    expect(isInLine()).toBe(false);
  });
});

it('leaves a row without a video as it was: no picture, no room, no words, no action, no tap', () => {
  show();
  expect(screen.queryByTestId('picture')).toBeNull();
  expect(screen.queryByTestId('log-videos-in-row')).toBeNull();
  expect(phone.taps).toHaveLength(1);
  expect(spoken().accessibilityLabel).not.toMatch(/video$/);
  expect(spoken().accessibilityActions.map(({ name }) => name)).not.toContain('openVideos');
});
