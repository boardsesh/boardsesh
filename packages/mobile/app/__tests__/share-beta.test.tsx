// @vitest-environment jsdom
vi.mock('../../src/components/AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../src/hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../src/components/PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { makeAscent } from '../../src/lib/__tests__/share-beta-fixture';
import { beginBetaShare } from '../../src/lib/share-beta-intent';
import type { ShareBetaAscentSource, ShareBetaListItem } from '../../src/lib/share-beta-list';

type MutationCallbacks = {
  onSuccess: () => void;
  onError: (error: unknown) => void;
};

const router = vi.hoisted(() => ({ back: vi.fn(), replace: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());
const notificationAsync = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const fetchNextPage = vi.hoisted(() => vi.fn());
const mutate = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());
const flashListState = vi.hoisted(() => ({
  props: null as null | { data: unknown[]; getItemType: (item: never) => string },
}));

const state = vi.hoisted(() => ({
  link: 'https://instagram.com/reel/abc',
  shareId: undefined as string | undefined,
  fetching: false,
  matchError: false,
  authenticated: true,
  profileId: 'user-1' as string | undefined,
  caption: 'Purple People Eater on the garage wall' as string | null,
  previewLink: undefined as string | undefined,
  ascents: [] as AscentFeedItem[],
  suggestions: [] as AscentFeedItem[],
  feedPending: false,
  hasNextPage: false,
  fetchingNextPage: false,
  attachPending: false,
}));

// The launch hold is covered by its own suite; here the screen renders as is.
vi.mock('../../src/components/launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: <Screen,>(Screen: Screen) => Screen,
}));

vi.mock('react-native', () => ({
  View: ({ children, onTouchStart }: { children?: ReactNode; onTouchStart?: () => void }) =>
    createElement('div', { onTouchStart }, children),
  TextInput: ({
    value,
    onChangeText,
    placeholder,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    placeholder?: string;
  }) =>
    createElement('input', {
      value,
      placeholder,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel }, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: Record<string, unknown>) => styles,
    hairlineWidth: 1,
  },
}));

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ link: state.link, shareId: state.shareId }),
  useNavigation: () => ({ isFocused: () => true }),
  useRouter: () => router,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const labels: Record<string, string> = {
        'mobile.betaVideos.attachSuccess': 'Beta attached',
        'mobile.betaVideos.attachError': 'Could not attach',
        'mobile.betaVideos.shareNoAscents': 'No ascents',
        'mobile.betaVideos.shareNoResults': 'No matches',
        'mobile.betaVideos.shareSuggestedTitle': 'Matched from the caption',
        'mobile.betaVideos.shareOtherAscents': 'Your other ascents',
      };
      return labels[key] ?? key;
    },
  }),
}));

vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 10 }) }));

vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: {
    data: ShareBetaListItem[];
    renderItem: (input: { item: ShareBetaListItem }) => ReactNode;
    keyExtractor: (item: ShareBetaListItem) => string;
    getItemType: (item: ShareBetaListItem) => string;
    ListFooterComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
  }) => {
    flashListState.props = props as unknown as typeof flashListState.props;
    return createElement(
      'div',
      { 'data-testid': 'flash-list' },
      props.data.length === 0
        ? props.ListEmptyComponent
        : props.data.map((item) =>
            createElement(
              'div',
              { key: props.keyExtractor(item), 'data-item-type': props.getItemType(item) },
              props.renderItem({ item }),
            ),
          ),
      props.ListFooterComponent,
    );
  },
}));

vi.mock('expo-image', () => ({ Image: () => createElement('div', { 'data-testid': 'image' }) }));

vi.mock('expo-haptics', () => ({
  notificationAsync,
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

vi.mock('../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: {
      background: '#fff',
      secondaryBackground: '#eee',
      label: '#000',
      secondaryLabel: '#666',
      tertiaryLabel: '#999',
      separator: '#ccc',
    },
    brandColors: { primary: '#6D28D9', error: '#c00' },
  }),
}));

vi.mock('../../src/providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.authenticated }),
}));

vi.mock('../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast }) }));

vi.mock('../../src/lib/graphql/hooks', () => ({
  useProfile: () => ({ data: state.profileId ? { id: state.profileId } : undefined }),
  useUserAscentsFeed: () => ({
    data: { pages: [{ userAscentsFeed: { items: state.ascents, hasMore: state.hasNextPage } }] },
    isPending: state.feedPending,
    hasNextPage: state.hasNextPage,
    isFetchingNextPage: state.fetchingNextPage,
    fetchNextPage,
  }),
  useAscentCaptionMatches: () => ({
    data: state.suggestions,
    isSuccess: !state.matchError,
    isFetching: state.fetching,
    isError: state.matchError,
  }),
  useAttachBetaLink: () => ({ isPending: state.attachPending, mutate }),
  useBetaLinkPreview: () => ({
    data: { link: state.previewLink, caption: state.caption, thumbnail: null },
    isLoading: false,
    isSuccess: true,
  }),
}));

vi.mock('../../src/lib/graphql/extract-error-message', () => ({
  extractGraphqlMessage: (error: unknown) => (error instanceof Error ? error.message : null),
}));

vi.mock('../../src/lib/analytics', () => ({ track }));

vi.mock('../../src/theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 },
  borderRadius: { sm: 4, md: 8 },
}));

vi.mock('../../src/theme/ios-colors', () => ({ iosSystemColors: { systemGray: '#888' } }));

vi.mock('../../src/components/Text', () => ({
  Text: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) =>
    createElement(accessibilityRole === 'header' ? 'h2' : 'span', null, children),
}));

vi.mock('../../src/components/Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { type: 'button', onClick: onPress }, title),
}));

vi.mock('../../src/components/Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }),
}));

vi.mock('../../src/components/ChromeIconButton', () => ({
  ChromeIconButton: ({
    icon,
    onPress,
    accessibilityLabel,
  }: {
    icon: string;
    onPress: () => void;
    accessibilityLabel: string;
  }) =>
    createElement('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel, 'data-icon': icon }),
  useChromeIconButtonSize: () => 44,
}));

vi.mock('../../src/components/ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'spinner' }),
}));

// Stand-in for the real row — this file is about the list, not the art.
vi.mock('../../src/components/share-beta/ShareBetaAscentRow', () => ({
  ShareBetaAscentRow: ({
    ascent,
    source,
    onActivate,
  }: {
    ascent: AscentFeedItem;
    source: ShareBetaAscentSource;
    onActivate: (ascent: AscentFeedItem, source: ShareBetaAscentSource) => void;
  }) =>
    createElement(
      'button',
      { type: 'button', 'aria-label': `attach-${ascent.uuid}`, onClick: () => onActivate(ascent, source) },
      ascent.climbName,
    ),
}));

import ShareBetaScreen from '../share-beta';

beforeEach(() => {
  vi.clearAllMocks();
  state.link = 'https://instagram.com/reel/abc';
  state.shareId = undefined;
  state.fetching = false;
  state.matchError = false;
  state.authenticated = true;
  state.profileId = 'user-1';
  state.caption = 'Purple People Eater on the garage wall';
  state.previewLink = undefined;
  state.ascents = [];
  state.suggestions = [];
  state.feedPending = false;
  state.hasNextPage = false;
  state.fetchingNextPage = false;
  state.attachPending = false;
  flashListState.props = null;
  fetchNextPage.mockResolvedValue({});
});

describe('ShareBetaScreen — one virtualized list', () => {
  it('puts the caption suggestions inside the FlashList data, not a header block', () => {
    state.suggestions = [makeAscent('suggested', 'shared-climb')];
    state.ascents = [makeAscent('other', 'other-climb')];

    const { getByText, getByRole, container } = render(<ShareBetaScreen />);

    expect(getByText('Matched from the caption')).toBeTruthy();
    expect(getByText('Your other ascents')).toBeTruthy();
    expect(getByRole('button', { name: 'attach-suggested' })).toBeTruthy();
    expect(getByRole('button', { name: 'attach-other' })).toBeTruthy();
    // Every row (headers included) came out of `data`, so nothing is mounted
    // outside the recycler.
    expect(flashListState.props?.data).toHaveLength(4);
    expect(container.querySelectorAll('[data-item-type="section"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-testid="flash-list"]')).toHaveLength(1);
  });

  it('does not list a suggested climb twice', () => {
    state.suggestions = [makeAscent('suggested', 'shared-climb')];
    state.ascents = [makeAscent('duplicate-recent', 'shared-climb'), makeAscent('other', 'other-climb')];

    const { getByRole, queryByRole } = render(<ShareBetaScreen />);

    expect(getByRole('button', { name: 'attach-suggested' })).toBeTruthy();
    expect(getByRole('button', { name: 'attach-other' })).toBeTruthy();
    expect(queryByRole('button', { name: 'attach-duplicate-recent' })).toBeNull();
  });

  it('shows the empty state when there is nothing to pick', () => {
    const { getByText } = render(<ShareBetaScreen />);

    expect(getByText('No ascents')).toBeTruthy();
  });
});

describe('ShareBetaScreen — attaching', () => {
  it('attaches the tapped ascent', () => {
    state.ascents = [makeAscent('tick-1')];

    const { getByRole } = render(<ShareBetaScreen />);
    fireEvent.click(getByRole('button', { name: 'attach-tick-1' }));

    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toEqual({
      boardType: 'kilter',
      climbUuid: 'climb-tick-1',
      link: 'https://instagram.com/reel/abc',
      angle: 40,
      tickUuid: 'tick-1',
    });
  });

  it('attaches the reel permalink the preview resolved from a share link', () => {
    state.link = 'https://www.instagram.com/share/BAc2efKhvK';
    state.previewLink = 'https://www.instagram.com/reel/Dg6Z-7hRH7c/';
    state.ascents = [makeAscent('tick-1')];

    const { getByRole } = render(<ShareBetaScreen />);
    fireEvent.click(getByRole('button', { name: 'attach-tick-1' }));

    expect(mutate.mock.calls[0][0]).toMatchObject({ link: 'https://www.instagram.com/reel/Dg6Z-7hRH7c/' });
  });

  it('reports the attach with the section it came from', () => {
    state.suggestions = [makeAscent('suggested', 'shared-climb')];
    state.ascents = [makeAscent('other', 'other-climb')];

    const { getByRole } = render(<ShareBetaScreen />);
    fireEvent.click(getByRole('button', { name: 'attach-suggested' }));
    const callbacks = mutate.mock.calls[0][1] as MutationCallbacks;
    callbacks.onSuccess();

    expect(track).toHaveBeenCalledWith('Beta Attached', {
      source: 'suggested',
      boardType: 'kilter',
      viaSearch: false,
      hasCaption: true,
    });
    expect(showToast).toHaveBeenCalledWith('Beta attached', 'success');
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('reports a browsed attach separately, and notes when there was no caption', () => {
    state.caption = null;
    state.ascents = [makeAscent('tick-1')];

    const { getByRole } = render(<ShareBetaScreen />);
    fireEvent.click(getByRole('button', { name: 'attach-tick-1' }));
    (mutate.mock.calls[0][1] as MutationCallbacks).onSuccess();

    expect(track).toHaveBeenCalledWith('Beta Attached', {
      source: 'other',
      boardType: 'kilter',
      viaSearch: false,
      hasCaption: false,
    });
  });

  it('does not report an attach that failed', () => {
    state.ascents = [makeAscent('tick-1')];

    const { getByRole, getByText } = render(<ShareBetaScreen />);
    fireEvent.click(getByRole('button', { name: 'attach-tick-1' }));
    act(() => {
      (mutate.mock.calls[0][1] as MutationCallbacks).onError(new Error('Already attached to Purple People Eater'));
    });

    expect(track).not.toHaveBeenCalled();
    expect(getByText('Already attached to Purple People Eater')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe('Instagram share-back', () => {
  beforeEach(() => {
    state.link = 'https://www.instagram.com/share/BAc2efKhvK';
    state.shareId = beginBetaShare(state.link, 'native').shareId;
    state.previewLink = 'https://www.instagram.com/reel/Dg6Z-7hRH7c/';
    state.caption = 'Finally! “Climb one” @ 40° on the Kilter Board. #boardsesh';
    state.suggestions = [makeAscent('one')];
  });

  it('uses the resolved permalink and the matched tick once without a tap', () => {
    state.fetching = true;
    const { rerender } = render(<ShareBetaScreen />);
    expect(mutate).not.toHaveBeenCalled();
    state.fetching = false;
    rerender(<ShareBetaScreen />);
    rerender(<ShareBetaScreen />);
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      { boardType: 'kilter', climbUuid: 'climb-one', link: state.previewLink, angle: 40, tickUuid: 'one' },
      expect.any(Object),
    );
    (mutate.mock.calls[0][1] as MutationCallbacks).onSuccess();
    expect(track).toHaveBeenCalledWith('Beta Attached', {
      source: 'automatic',
      boardType: 'kilter',
      viaSearch: false,
      hasCaption: true,
    });
    expect(showToast).toHaveBeenCalledWith('Beta attached · Climb one', 'success');
    expect(router.back).toHaveBeenCalledOnce();
  });

  it('leaves an ambiguous match in the picker', () => {
    state.suggestions.push({ ...makeAscent('two'), climbName: 'Climb one' });
    const { getByRole } = render(<ShareBetaScreen />);
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: 'attach-two' }));
    expect(mutate.mock.calls[0][0].tickUuid).toBe('two');
  });

  it('keeps a direct link manual even with an exact match', () => {
    state.shareId = undefined;
    render(<ShareBetaScreen />);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps the choice manual from the moment a climber touches a row', () => {
    state.fetching = true;
    state.ascents = [makeAscent('other')];
    const { getByRole, getByText, rerender } = render(<ShareBetaScreen />);
    expect(getByText('mobile.betaVideos.shareReadingCaption')).toBeTruthy();
    fireEvent.touchStart(getByRole('button', { name: 'attach-other' }));
    state.fetching = false;
    rerender(<ShareBetaScreen />);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('lets a search win even before debounce and after clearing', () => {
    state.fetching = true;
    const { getByRole, rerender } = render(<ShareBetaScreen />);
    fireEvent.change(getByRole('textbox'), { target: { value: 'q' } });
    state.fetching = false;
    rerender(<ShareBetaScreen />);
    fireEvent.change(getByRole('textbox'), { target: { value: '' } });
    expect(mutate).not.toHaveBeenCalled();
  });

  it.each(['empty caption', 'failed lookup'])('stays manual after a refetch following a %s', (reason) => {
    const caption = state.caption;
    if (reason === 'empty caption') {
      state.caption = null;
    } else {
      state.matchError = true;
    }
    const { rerender } = render(<ShareBetaScreen />);
    state.matchError = false;
    state.caption = caption;
    rerender(<ShareBetaScreen />);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('keeps a name-only suggestion manual', () => {
    state.caption = 'Sent "Climb one" today!';
    render(<ShareBetaScreen />);
    expect(mutate).not.toHaveBeenCalled();
  });

  it('shows a failed automatic save inline and allows a manual retry', () => {
    const { getByText, getByRole } = render(<ShareBetaScreen />);
    act(() => (mutate.mock.calls[0][1] as MutationCallbacks).onError(new Error('Already linked')));
    expect(getByText('Already linked')).toBeTruthy();
    expect(mutate).toHaveBeenCalledOnce();
    expect(router.back).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: 'attach-one' }));
    expect(mutate).toHaveBeenCalledTimes(2);
  });

  it('gives a second share its own decision and ignores late success', () => {
    const { rerender } = render(<ShareBetaScreen />);
    state.shareId = beginBetaShare(state.link, 'native').shareId;
    rerender(<ShareBetaScreen />);
    expect(mutate).toHaveBeenCalledTimes(2);
    (mutate.mock.calls[0][1] as MutationCallbacks).onSuccess();
    expect(router.back).not.toHaveBeenCalled();
  });
});
