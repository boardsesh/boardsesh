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
// state, where the bar puts the button, what is saved and what the top bar says.
// The board, header and other leaves are stand-ins; the scene's own rules are real.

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
    previousNext: true,
    hasWall: true,
    boardControl: bar.boardControl,
    boardSwitch: bar.wallControl?.state === 'switch_board',
    miniPlayerMirrors: bar.miniPlayerMirrors,
    climbLater: bar.climbLater?.offer,
  });
  const resolveShown = () => {
    if (layout.climbLaterBesideWall || layout.secondaryRow.includes('climbLaterBeside')) {
      return 'beside';
    }
    if (layout.secondaryRow.includes('climbLaterWide')) {
      return 'wide';
    }
    return layout.hidden.climbLater ? 'menu' : 'own';
  };
  return {
    wall: bar.wallControl?.state,
    shown: resolveShown(),
    isSaved: bar.climbLater?.target ? climbLaterStore.getSave(bar.climbLater.target) !== undefined : false,
    news: caption.climbLaterNews.get()?.news ?? null,
  };
}

describe('the Climb later stories of the player', () => {
  it.each([
    ['connect', 'connect', 'beside', false, null],
    ['connectSaved', 'connect', 'beside', true, null],
    ['putOnBoard', 'put_on_wall', 'beside', false, null],
    ['switchBoard', 'switch_board', 'beside', false, null],
    ['noBoard', null, 'wide', false, null],
    ['noBoardSaved', null, 'wide', true, null],
    ['bulb', 'connect', 'beside', false, null],
    ['ownButton', 'connect', 'own', true, null],
    ['besideMiniPlayer', 'connect', 'beside', false, null],
    ['besideMiniPlayerSaved', 'connect', 'beside', true, null],
    ['besideMiniPlayerNoBoard', null, 'wide', false, null],
    ['connected', 'lit', 'menu', false, null],
    ['putOnFriendsBoard', 'put_on_wall', 'beside', false, null],
    ['notReady', 'connect', 'menu', false, null],
    ['sprayWall', 'release_wall', 'menu', false, null],
    ['saidSaved', 'connect', 'beside', true, 'saved'],
    ['saidSavedInWorkout', 'connect', 'beside', true, 'saved'],
    ['saidRemoved', 'connect', 'beside', false, 'removed'],
    ['saidFailed', 'connect', 'beside', false, 'failed'],
    ['saidNotRemoved', 'connect', 'beside', true, 'notRemoved'],
    ['saidFull', 'connect', 'beside', false, 'full'],
  ])('%s', (key, wall, shown, isSaved, news) => {
    expect(open(key)).toEqual({ wall, shown, isSaved, news });
  });

  it('has every story here', () => {
    expect(Object.keys(stories.stories)).toHaveLength(21);
  });
});
