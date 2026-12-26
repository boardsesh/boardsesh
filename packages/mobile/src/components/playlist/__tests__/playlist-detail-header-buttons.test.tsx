// @vitest-environment jsdom
// The shared list header hands the width its buttons really have to the bar that
// draws the name. Where the name then stands is in playlist-collapsed-header-bar.test.
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, type ComponentProps, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/queue';

type LayoutEvent = { nativeEvent: { layout: { width: number } } };
const seen = vi.hoisted(() => ({
  buttonsWidth: -1,
  onButtonsLayout: null as ((event: LayoutEvent) => void) | null,
  scrollTo: null as ((stage: 0 | 1 | 2, before: number) => void) | null,
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  RefreshControl: () => null,
  View: ({ children, onLayout }: { children?: ReactNode; onLayout?: (event: LayoutEvent) => void }) => {
    // The header is drawn on its own, so its row is the last one asked for.
    if (onLayout) {
      seen.onButtonsLayout = onLayout;
    }
    return createElement('div', { 'data-measured': onLayout ? true : undefined }, children);
  },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {}, hairlineWidth: 1 },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: 'div' },
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedStyle: () => ({}),
  useAnimatedReaction: (_stage: unknown, react: typeof seen.scrollTo) => {
    seen.scrollTo = react;
  },
  runOnJS: (callback: unknown) => callback,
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
vi.mock('../PlaylistFilterHeaderButton', () => ({ PlaylistFilterHeaderButton: () => '≡' }));
vi.mock('../PlaylistPlayHeaderButton', () => ({ PlaylistPlayHeaderButton: () => 'play' }));
vi.mock('../PlaylistCollapsedHeaderBar', () => ({
  PlaylistCollapsedHeaderBar: ({ buttonsWidth }: { buttonsWidth: number }) => {
    seen.buttonsWidth = buttonsWidth;
    return null;
  },
}));

import { glassSize } from '../../../theme/layout';
import { PlaylistDetailPresentation } from '../PlaylistDetailPresentation';

const CLIMBS = [{ uuid: 'climb-1' }] as unknown as Climb[];

afterEach(cleanup);

function openList(more: Record<string, unknown> = {}) {
  const setHeaderOptions = vi.fn<(options: Record<string, unknown>) => void>();
  const props = {
    hero: { name: 'Climb later', climbCount: 1 },
    climbs: CLIMBS,
    setHeaderOptions,
    wrapList: (list: ReactNode) => list,
    fetchNextPage: vi.fn(),
    onActivateClimb: vi.fn(),
    ...more,
  } as unknown as ComponentProps<typeof PlaylistDetailPresentation>;
  render(<PlaylistDetailPresentation {...props} />);
  const drawHeader = () => (setHeaderOptions.mock.lastCall![0].headerRight as () => ReactNode)();
  return { setHeaderOptions, drawHeader };
}
const measureButtons = (width: number) => act(() => seen.onButtonsLayout?.({ nativeEvent: { layout: { width } } }));

it('gives the bar with the name the width the header buttons have, without setting the header again', () => {
  const { setHeaderOptions, drawHeader } = openList();
  expect(seen.buttonsWidth).toBe(0);

  const header = render(<>{drawHeader()}</>);
  // Not measured yet, and never 0 while there are buttons: the most there can be.
  expect(seen.buttonsWidth).toBe(3 * glassSize.standard);
  measureButtons(132);
  expect(seen.buttonsWidth).toBe(132);
  expect(setHeaderOptions).toHaveBeenCalledTimes(1);

  // The buttons left the header, as when the list turned out empty.
  header.unmount();
  expect(seen.buttonsWidth).toBe(0);
});

it('keeps room for ≡ from the start, so the name stays put when it joins further down', () => {
  const { drawHeader } = openList({ filterBar: 'chips', filterAction: { activeCount: 0, onPress: vi.fn() } });
  const header = render(<>{drawHeader()}</>);
  measureButtons(92);
  expect(header.container.textContent).toBe('play');
  expect(seen.buttonsWidth).toBe(92 + glassSize.standard);

  act(() => seen.scrollTo?.(2, 1));
  header.rerender(<>{drawHeader()}</>);
  expect(header.container.textContent).toBe('≡play');
  // Not measured with the others: its room is there already.
  expect(header.container.querySelector('[data-measured]')?.textContent).toBe('play');
  expect(seen.buttonsWidth).toBe(92 + glassSize.standard);
});

it('keeps no room for ≡ where it never comes: no filters, or the list is being edited', () => {
  const filterAction = { activeCount: 0, onPress: vi.fn() };
  openList({ filterAction });
  expect(seen.buttonsWidth).toBe(0);
  openList({ filterBar: 'chips', filterAction, editMode: true });
  expect(seen.buttonsWidth).toBe(0);
});
