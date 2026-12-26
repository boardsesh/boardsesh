// @vitest-environment jsdom
// The shared list header hands the width its buttons really have to the bar that
// draws the name. Where the name then stands is in playlist-collapsed-header-bar.test.
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/queue';

type LayoutEvent = { nativeEvent: { layout: { width: number } } };
const seen = vi.hoisted(() => ({ buttonsWidth: -1, onButtonsLayout: null as ((event: LayoutEvent) => void) | null }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  RefreshControl: () => null,
  View: ({ children, onLayout }: { children?: ReactNode; onLayout?: (event: LayoutEvent) => void }) => {
    // The header is drawn on its own, so its row is the last one asked for.
    if (onLayout) {
      seen.onButtonsLayout = onLayout;
    }
    return createElement('div', null, children);
  },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {}, hairlineWidth: 1 },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: 'div' },
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedStyle: () => ({}),
  useAnimatedReaction: () => {},
  runOnJS: (callback: unknown) => callback,
  interpolate: () => 0,
  Extrapolation: {},
}));
vi.mock('react-native-paper', () => ({ Appbar: {} }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62 }) }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('@shopify/flash-list', () => ({ FlashList: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-header-actions', () => ({
  ownHeaderRight: (headerRight: unknown) => ({ headerRight }),
}));
vi.mock('../../../hooks/use-pull-refresh', () => ({ usePullRefresh: () => ({}) }));
vi.mock('../../../hooks/use-typography-styles', () => ({ useTypographyStyles: () => ({}) }));
vi.mock('../../../lib/playlists/playlist-cover-grade', () => ({ usePlaylistCoverGrade: () => null }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: 'liquidGlass', systemColors: {}, brandColors: {} }),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../CardActionRow', () => ({ CardActionRow: () => null }));
vi.mock('../../chrome/MaterialAppbarBackAction', () => ({ MaterialAppbarBackAction: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../PlaylistAddToQueueRow', () => ({ PlaylistAddToQueueRow: () => null }));
vi.mock('../PlaylistDetailCover', () => ({ PlaylistDetailCover: () => null }));
vi.mock('../PlaylistPageHeader', () => ({ PlaylistPageHeader: () => null }));
vi.mock('../PlaylistFilterHeaderButton', () => ({ PlaylistFilterHeaderButton: () => null }));
vi.mock('../PlaylistPlayHeaderButton', () => ({ PlaylistPlayHeaderButton: () => 'play' }));
vi.mock('../PlaylistCollapsedHeaderBar', () => ({
  PlaylistCollapsedHeaderBar: ({ buttonsWidth }: { buttonsWidth: number }) => {
    seen.buttonsWidth = buttonsWidth;
    return null;
  },
}));

import { PlaylistDetailPresentation } from '../PlaylistDetailPresentation';

const CLIMBS = [{ uuid: 'climb-1' }] as unknown as Climb[];

afterEach(cleanup);

it('gives the bar with the name the width the header buttons have, without setting the header again', () => {
  const setHeaderOptions = vi.fn<(options: Record<string, unknown>) => void>();
  const props = {
    hero: { name: 'Climb later', climbCount: 1 },
    climbs: CLIMBS,
    setHeaderOptions,
    wrapList: (list: ReactNode) => list,
    fetchNextPage: vi.fn(),
    onActivateClimb: vi.fn(),
  } as unknown as ComponentProps<typeof PlaylistDetailPresentation>;
  render(<PlaylistDetailPresentation {...props} />);
  expect(seen.buttonsWidth).toBe(0);

  const headerRight = setHeaderOptions.mock.lastCall![0].headerRight as () => ReactNode;
  const header = render(<>{headerRight()}</>);
  act(() => seen.onButtonsLayout?.({ nativeEvent: { layout: { width: 132 } } }));
  expect(seen.buttonsWidth).toBe(132);
  expect(setHeaderOptions).toHaveBeenCalledTimes(1);

  // The buttons left the header, as when the list turned out empty.
  header.unmount();
  expect(seen.buttonsWidth).toBe(0);
});
