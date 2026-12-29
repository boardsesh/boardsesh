// @vitest-environment jsdom
// The muted line under a list's name: its count, then who saved it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, Fragment, type ComponentProps, type ReactNode } from 'react';

const theme = vi.hoisted(() => ({ variant: 'liquidGlass' }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  RefreshControl: () => null,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {}, hairlineWidth: 1 },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ dark }: { dark: string }) => dark,
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: 'div' },
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedStyle: () => ({}),
  useAnimatedReaction: () => undefined,
  runOnJS: (callback: unknown) => callback,
}));
vi.mock('react-native-paper', () => ({
  Appbar: { Header: () => null, Content: () => null, Action: () => null },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62 }) }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ ListHeaderComponent }: { ListHeaderComponent: ReactNode }) =>
    createElement(Fragment, null, ListHeaderComponent),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) => (options ? `${options.count} climbs` : key),
  }),
}));
vi.mock('../../../hooks/use-header-actions', () => ({ ownHeaderRight: () => ({}) }));
vi.mock('../../../hooks/use-pull-refresh', () => ({ usePullRefresh: () => ({}) }));
vi.mock('../../../hooks/use-typography-styles', () => ({ useTypographyStyles: () => ({}) }));
vi.mock('../../../lib/playlists/playlist-cover-grade', () => ({ usePlaylistCoverGrade: () => null }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: theme.variant, systemColors: {}, brandColors: { primary: '#8B6CFF' } }),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../CardActionRow', () => ({ CardActionRow: () => null }));
vi.mock('../../chrome/MaterialAppbarBackAction', () => ({ MaterialAppbarBackAction: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../PlaylistAddToQueueRow', () => ({ PlaylistAddToQueueRow: () => null }));
vi.mock('../PlaylistDetailCover', () => ({ PlaylistDetailCover: () => null }));
vi.mock('../PlaylistPageHeader', () => ({ PlaylistPageHeader: () => null }));
vi.mock('../PlaylistFilterHeaderButton', () => ({ PlaylistFilterHeaderButton: () => null }));
vi.mock('../PlaylistPlayHeaderButton', () => ({ PlaylistPlayHeaderButton: () => null }));
vi.mock('../PlaylistCollapsedHeaderBar', () => ({ PlaylistCollapsedHeaderBar: () => null }));

import type { PlaylistDetailHero } from '../playlist-detail-types';
import { PlaylistDetailPresentation } from '../PlaylistDetailPresentation';

afterEach(cleanup);

/** Every line of text in the header, the name first. */
function headerLines(count: Pick<PlaylistDetailHero, 'climbCount' | 'countLabel' | 'savedLabel'>) {
  const props = {
    hero: { name: 'Liked', ...count },
    climbs: [],
    setHeaderOptions: vi.fn(),
    wrapList: (list: ReactNode) => list,
    fetchNextPage: vi.fn(),
    onActivateClimb: vi.fn(),
  } as unknown as ComponentProps<typeof PlaylistDetailPresentation>;
  const { container } = render(<PlaylistDetailPresentation {...props} />);
  return Array.from(container.querySelectorAll('span'), (line) => line.textContent);
}

describe.each(['liquidGlass', 'material'])('the count line on %s', (variant) => {
  it('is left out, with no blank line, when the count is unknown', () => {
    theme.variant = variant;
    expect(headerLines({ climbCount: undefined })).toEqual(['Liked']);
  });

  it('keeps who saved it when the count is unknown', () => {
    theme.variant = variant;
    expect(headerLines({ climbCount: undefined, savedLabel: 'Saved by 12' })).toEqual(['Liked', 'Saved by 12']);
  });

  it('shows a known count, 0 included', () => {
    theme.variant = variant;
    expect(headerLines({ climbCount: 0 })).toEqual(['Liked', '0 climbs']);
    cleanup();
    expect(headerLines({ climbCount: 14, savedLabel: 'Saved by 12' })).toEqual(['Liked', '14 climbs · Saved by 12']);
  });

  it('shows a label of its own over an unknown count', () => {
    theme.variant = variant;
    expect(headerLines({ climbCount: undefined, countLabel: '3 drafts' })).toEqual(['Liked', '3 drafts']);
  });
});
