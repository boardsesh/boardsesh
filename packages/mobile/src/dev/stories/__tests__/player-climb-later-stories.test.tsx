// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { resolveActionBarLayout } from '../../../components/play-drawer/action-bar-layout';
import type { PlayDrawerActionBar } from '../../../components/play-drawer/PlayDrawerActionBar';
import type { PlayerTopCaptionProps } from '../../../components/play-drawer/PlayerTopCaption';
import { DEFAULT_PLAYER_BUTTONS } from '../../../lib/player-buttons';
import stories from '../../../components/play-drawer/PlayerClimbLater.stories';

// Each Climb later story shows the state it is named after: the wall button's
// state and its row, where the bar puts the bookmark, what is saved and what the
// top bar says. The board, header and other leaves are stand-ins; the scene's own
// rules are real.

type BarProps = Parameters<typeof PlayDrawerActionBar>[0];
const seen = vi.hoisted(() => ({ bar: null as unknown, caption: null as unknown }));

vi.mock('../../../components/play-drawer/PlayDrawerActionBar', () => ({
  PlayDrawerActionBar: (props: unknown) => {
    seen.bar = props;
    return null;
  },
}));
vi.mock('../../../components/play-drawer/PlayerTopCaption', () => ({
  PlayerTopCaption: (props: unknown) => {
    seen.caption = props;
    return null;
  },
}));
vi.mock('../../../components/play-drawer/PlayStageView', () => ({
  PlayStageView: ({ topChrome, controls }: { topChrome: ReactNode; controls: ReactNode }) =>
    createElement('div', null, topChrome, controls),
}));
vi.mock('../../../components/play-drawer/PlayTopChromeView', () => ({
  PlayTopChromeView: ({ caption }: { caption: ReactNode }) => createElement('div', null, caption),
}));
vi.mock('../../../components/play-drawer/PlayDrawerHeaderView', () => ({ PlayDrawerHeader: () => null }));
vi.mock('../../../components/play-drawer/WallStatePillView', () => ({ WallStatePillView: () => null }));
vi.mock('../../../components/play-drawer/SwipeBoardCarousel', () => ({ SwipeBoardCarousel: () => null }));
vi.mock('../../../components/play-drawer/use-swipe-pager', () => ({
  useSwipePager: () => ({ pager: {}, stepSignal: 0 }),
  useSwipeNavigation: () => {},
  useSwipePages: () => ({ value: 0 }),
}));
vi.mock('../../../components/play-drawer/use-wall-swap', () => ({ useWallSwap: () => ({ value: null }) }));
vi.mock('../../../components/play-drawer/swap-look-driver', () => ({ swapLookTransition: () => ({}) }));
vi.mock('../../../components/play-drawer/player-swap-look', () => ({
  PLAYER_SWAP_LOOK: {},
  PLAYER_SWAP_LOOK_ENCODED: {},
}));
vi.mock('../../../components/ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../../../lib/board-render/gpu-native-capability', () => ({ climbOverlayGpuApiVersion: 0 }));
vi.mock('../../../hooks/use-horizontal-safe-area', () => ({ useHorizontalSafeArea: () => ({ left: 0, right: 0 }) }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../StorySprayBoard', () => ({ StorySprayBoard: () => null }));
vi.mock('../StoryBoard', () => ({ StoryBoard: () => null }));
vi.mock('../use-story-wall-glow', () => ({ useStoryWallGlow: () => null }));
vi.mock('react-native-reanimated', () => ({
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedReaction: () => {},
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: <T,>(options: { ios?: T; default?: T }) => options.ios ?? options.default },
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: {} },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(cleanup);

function open(key: string) {
  const story = stories.stories[key];
  if (!story) {
    throw new Error(`no story ${key}`);
  }
  render(createElement(() => story.render({ onReady: () => {}, onError: () => {} })));
  const bar = seen.bar as BarProps;
  const caption = seen.caption as PlayerTopCaptionProps;
  const layout = resolveActionBarLayout({
    supportsMirroring: bar.supportsMirroring,
    isAnonymous: false,
    commitButton: bar.commitButton ?? null,
    workoutOutcome: false,
    showLightbulb: true,
    hasShare: false,
    angleAvailable: false,
    buttons: bar.buttons ?? DEFAULT_PLAYER_BUTTONS,
    previousNext: false,
    hasWall: true,
    boardControl: bar.boardControl,
    boardSwitch: bar.wallControl?.state === 'switch_board',
    miniPlayerMirrors: bar.miniPlayerMirrors,
    climbLaterOffered: bar.climbLater?.isOffered,
  });
  // The scene has no Share and no Angle sheet, so Play next leads the bar.
  const resolveShown = () => {
    if (layout.primaryCenter !== 'tick') {
      return layout.primaryCenter;
    }
    return layout.innerLeadingSlot;
  };
  // Never beside the wall button.
  if (bar.boardControl !== 'lightbulb') {
    expect(['', 'wallControl']).toContain(layout.secondaryRow.toString());
  }
  return {
    wall: bar.wallControl?.state,
    shown: resolveShown(),
    isSaved: bar.climbLater?.target ? climbLaterStore.getSave(bar.climbLater.target) !== undefined : false,
    news: caption.climbLaterNews.get()?.news ?? null,
  };
}

describe('the Climb later stories of the player', () => {
  it.each([
    ['connect', 'connect', 'climbLater', false, null],
    ['connectSaved', 'connect', 'climbLater', true, null],
    ['putOnBoard', 'put_on_wall', 'climbLater', false, null],
    ['putOnBoardSaved', 'put_on_wall', 'climbLater', true, null],
    ['putOnFriendsBoard', 'put_on_wall', 'climbLater', false, null],
    ['switchBoard', 'switch_board', 'climbLater', false, null],
    ['connected', 'lit', 'climbLater', false, null],
    ['connectedSaved', 'lit', 'climbLater', true, null],
    ['noBoard', null, 'climbLater', false, null],
    ['sprayWall', 'release_wall', 'climbLater', false, null],
    ['bulb', 'connect', 'climbLater', false, null],
    ['besideMiniPlayer', 'connect', 'wallControlFull', false, null],
    ['besideMiniPlayerConnected', 'lit', 'wallControlFull', false, null],
    ['besideMiniPlayerNoBoard', null, 'wallControlFull', false, null],
    ['loading', 'connect', 'climbLater', false, null],
    ['notOffered', 'connect', 'favorite', false, null],
    ['ownBarWithHeart', 'connect', 'favorite', false, null],
    ['saidSaved', 'connect', 'climbLater', true, 'saved'],
    ['saidSavedInWorkout', 'connect', 'climbLater', true, 'saved'],
    ['saidRemoved', 'connect', 'climbLater', false, 'removed'],
    ['saidFailed', 'connect', 'climbLater', false, 'failed'],
    ['saidNotRemoved', 'connect', 'climbLater', true, 'notRemoved'],
    ['saidFull', 'connect', 'climbLater', false, 'full'],
  ])('%s', (key, wall, shown, isSaved, news) => {
    expect(open(key)).toEqual({ wall, shown, isSaved, news });
  });

  it('has every story here', () => {
    expect(Object.keys(stories.stories)).toHaveLength(23);
  });
});
