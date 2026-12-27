// @vitest-environment jsdom
vi.mock('../../../hooks/use-end-reached-while-focused');
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render, fireEvent } from '@testing-library/react';
import { createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react';

const social = vi.hoisted(() => ({
  mutate: vi.fn(),
  latestSearchQuery: '',
  publicProfileRefetch: vi.fn(),
  followersRefetch: vi.fn(),
  followingRefetch: vi.fn(),
  searchRefetch: vi.fn(),
  refresh: null as (() => void) | null,
  searchError: false,
  // Every prop the mounted list was given.
  listProps: undefined as Record<string, unknown> | undefined,
}));

const follower = {
  id: 'follower-1',
  displayName: 'Ada Lovelace',
  avatarUrl: null,
  followerCount: 1,
  followingCount: 2,
  isFollowedByMe: true,
};

const following = {
  id: 'following-1',
  displayName: 'Grace Hopper',
  avatarUrl: null,
  followerCount: 3,
  followingCount: 4,
  isFollowedByMe: true,
};

const searchResult = {
  user: {
    id: 'friend-1',
    displayName: 'Marco',
    avatarUrl: null,
    followerCount: 5,
    followingCount: 6,
    isFollowedByMe: false,
  },
  recentAscentCount: 7,
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const count = Number(options?.count ?? 0);
      const translations: Record<string, string> = {
        'metadata.dashboard.title': 'You',
        'mobile.unknownName': 'Climber',
        'mobile.social.title': 'Social',
        'mobile.social.followers': 'Followers',
        'mobile.social.following': 'Following',
        'mobile.social.findFriends': 'Find',
        'mobile.social.searchPlaceholder': 'Search climbers',
        'mobile.social.clearSearch': 'Clear search',
        'mobile.social.you': 'You',
        'mobile.social.followAction': 'Follow',
        'mobile.social.unfollowAction': 'Unfollow',
        'mobile.social.emptyFollowers': 'No followers yet',
        'mobile.social.emptyFollowing': 'Not following anyone yet',
        'mobile.social.searchHint': 'Type at least 2 characters to search climbers',
        'mobile.social.emptySearch': 'No climbers found',
        'mobile.social.loadError': "Couldn't load climbers",
        'mobile.social.retry': 'Try again',
      };
      const name = typeof options?.name === 'string' ? options.name : '';
      if (key === 'mobile.social.followUser') {
        return `Follow ${name}`;
      }
      if (key === 'mobile.social.unfollowUser') {
        return `Unfollow ${name}`;
      }
      if (key === 'mobile.social.followerCount') {
        return `${count} follower${count === 1 ? '' : 's'}`;
      }
      if (key === 'mobile.social.followingCount') {
        return `${count} following`;
      }
      if (key === 'mobile.social.recentAscents') {
        return `${count} ascents this month`;
      }
      return translations[key] ?? key;
    },
  }),
}));

// ReadableColumn pads by the side safe area; a portrait phone has none.
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityState?: { selected?: boolean };
  }) =>
    createElement(
      'button',
      {
        onClick: onPress,
        'aria-label': accessibilityLabel,
        'data-selected': accessibilityState?.selected === undefined ? undefined : String(accessibilityState.selected),
      },
      children,
    ),
  TextInput: ({
    value,
    onChangeText,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (value: string) => void;
    placeholder?: string;
  }) =>
    createElement('input', {
      value: value ?? '',
      placeholder,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
  RefreshControl: ({ onRefresh }: { onRefresh?: () => void }) => {
    social.refresh = onRefresh ?? null;
    return null;
  },
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
  },
}));

vi.mock('@shopify/flash-list', () => ({
  FlashList: forwardRef(
    (
      props: {
        data?: unknown[];
        renderItem: (input: { item: unknown; index: number }) => ReactNode;
        refreshControl?: ReactNode;
        ListHeaderComponent?: ReactNode;
        ListEmptyComponent?: ReactNode;
        ListFooterComponent?: ReactNode;
      },
      ref,
    ) => {
      const { data, renderItem, refreshControl, ListHeaderComponent, ListEmptyComponent, ListFooterComponent } = props;
      social.listProps = props;
      useImperativeHandle(ref, () => ({ scrollToTop: vi.fn() }));
      return createElement(
        'div',
        { 'data-list': 'true' },
        ListHeaderComponent,
        refreshControl,
        data?.length
          ? data.map((item, index) => createElement('div', { key: index }, renderItem({ item, index })))
          : ListEmptyComponent,
        ListFooterComponent,
      );
    },
  ),
}));

vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    selection: { text: '#111111', checkmark: '#00AA55', fill: 'rgba(0, 170, 85, 0.18)' },
    systemColors: {
      fill: '#eee',
      label: '#000',
      secondaryLabel: '#666',
      tertiaryLabel: '#999',
      secondaryBackground: '#fff',
      separator: '#ddd',
    },
    brandColors: { primary: '#6D28D9' },
    features: { inBodyLargeTitle: true, filtersInTopChrome: false, summaryExcludesGradeFilter: false },
    variant: 'liquidGlass',
  }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 8: 32, 16: 64 },
  borderRadius: { lg: 12, full: 9999 },
}));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: { systemGray: '#999' } }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }),
}));
vi.mock('../../Avatar', () => ({ Avatar: () => createElement('div', { 'data-avatar': 'true' }) }));
vi.mock('../../PressableAvatar', () => ({ PressableAvatar: () => null }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-spinner': 'true' }),
}));
vi.mock('../../Button', () => ({
  Button: ({
    title,
    onPress,
    accessibilityLabel,
  }: {
    title: string;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, title),
}));
vi.mock('../../ListRow', () => ({
  ListRow: ({ title, subtitle, trailing }: { title: string; subtitle?: string; trailing?: ReactNode }) =>
    createElement(
      'div',
      null,
      createElement('span', null, title),
      subtitle ? createElement('span', null, subtitle) : null,
      trailing,
    ),
}));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: Array<{ key: string; label: string }>;
    onSelect: (key: 'followers' | 'following' | 'search') => void;
  }) =>
    createElement(
      'div',
      null,
      options.map((option) =>
        createElement('button', { key: option.key, onClick: () => onSelect(option.key as never) }, option.label),
      ),
    ),
}));

vi.mock('../../../lib/graphql/hooks', () => ({
  usePublicProfile: () => ({
    data: { followerCount: 1, followingCount: 1 },
    isRefetching: false,
    refetch: social.publicProfileRefetch,
  }),
  useFollowers: () => ({
    data: { pages: [{ users: [follower], hasMore: false, totalCount: 1 }] },
    isPending: false,
    isError: false,
    isRefetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    refetch: social.followersRefetch,
    fetchNextPage: vi.fn(),
  }),
  useFollowing: () => ({
    data: { pages: [{ users: [following], hasMore: false, totalCount: 1 }] },
    isPending: false,
    isError: false,
    isRefetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    refetch: social.followingRefetch,
    fetchNextPage: vi.fn(),
  }),
  useSearchUsers: (query: string) => {
    social.latestSearchQuery = query;
    return {
      data:
        query.length >= 2 && !social.searchError
          ? { pages: [{ results: [searchResult], hasMore: false, totalCount: 1 }] }
          : undefined,
      isPending: false,
      isError: social.searchError,
      isRefetching: false,
      isFetchingNextPage: false,
      hasNextPage: false,
      refetch: social.searchRefetch,
      fetchNextPage: vi.fn(),
    };
  },
  useToggleUserFollow: () => ({
    mutate: social.mutate,
    isPending: false,
    variables: undefined,
  }),
}));

import { SocialTab } from '../SocialTab';
import { createScrollEdgeBackdrop, type ScrollEdgeBackdrop } from '../../../hooks/use-scroll-edge-backdrop';

describe('SocialTab', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    social.mutate.mockReset();
    social.latestSearchQuery = '';
    social.publicProfileRefetch.mockReset();
    social.followersRefetch.mockReset();
    social.followingRefetch.mockReset();
    social.searchRefetch.mockReset();
    social.refresh = null;
    social.searchError = false;
    social.listProps = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('marks only the active filter card as selected and gives it a checkmark', () => {
    const { container, getAllByRole } = render(<SocialTab userId="me" />);
    const selected = () => Array.from(container.querySelectorAll('[data-selected="true"]'));

    expect(selected()).toHaveLength(1);
    expect(selected()[0].querySelector('[data-icon="check.small"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-icon="check.small"]')).toHaveLength(1);

    // Switch to the other card: selection and checkmark move with it.
    const unselectedCard = container.querySelector('[data-selected="false"]') as HTMLElement;
    fireEvent.click(unselectedCard);
    expect(selected()).toHaveLength(1);
    expect(selected()[0]).toBe(unselectedCard);
    expect(unselectedCard.querySelector('[data-icon="check.small"]')).not.toBeNull();
    expect(getAllByRole('button').length).toBeGreaterThan(1);
  });

  it('shows follower rows by default', () => {
    const { getByText } = render(<SocialTab userId="me" />);

    expect(getByText('Ada Lovelace')).toBeTruthy();
    expect(getByText('1 follower · 2 following')).toBeTruthy();
  });

  it('debounces climber search and follows a result from the Find segment', () => {
    const { getByText, getByPlaceholderText } = render(<SocialTab userId="me" />);

    fireEvent.click(getByText('Find'));
    expect(getByText('Type at least 2 characters to search climbers')).toBeTruthy();

    fireEvent.change(getByPlaceholderText('Search climbers'), { target: { value: 'ma' } });
    expect(social.latestSearchQuery).toBe('');

    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(social.latestSearchQuery).toBe('ma');
    expect(getByText('Marco')).toBeTruthy();
    expect(getByText('7 ascents this month')).toBeTruthy();

    fireEvent.click(getByText('Follow'));
    expect(social.mutate).toHaveBeenCalledWith({ userId: 'friend-1', isFollowedByMe: false });
  });

  it('does not refetch disabled search queries on pull-to-refresh', () => {
    const { getByText, getByPlaceholderText } = render(<SocialTab userId="me" />);

    fireEvent.click(getByText('Find'));
    fireEvent.change(getByPlaceholderText('Search climbers'), { target: { value: 'm' } });

    act(() => {
      social.refresh?.();
    });

    expect(social.publicProfileRefetch).toHaveBeenCalledOnce();
    expect(social.searchRefetch).not.toHaveBeenCalled();
  });

  it('does not show search debounce state after switching back to followers', () => {
    const { getAllByText, getByText, getByPlaceholderText } = render(<SocialTab userId="me" />);

    fireEvent.click(getByText('Find'));
    fireEvent.change(getByPlaceholderText('Search climbers'), { target: { value: 'ma' } });
    fireEvent.click(getAllByText('Followers').at(-1)!);

    expect(getByText('Ada Lovelace')).toBeTruthy();
    expect(getByText('1 follower · 2 following')).toBeTruthy();
  });

  it('does not refetch a stale debounced search after the live query becomes too short', () => {
    const { getByText, getByPlaceholderText } = render(<SocialTab userId="me" />);

    fireEvent.click(getByText('Find'));
    fireEvent.change(getByPlaceholderText('Search climbers'), { target: { value: 'ma' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(social.latestSearchQuery).toBe('ma');

    fireEvent.change(getByPlaceholderText('Search climbers'), { target: { value: 'm' } });
    expect(social.latestSearchQuery).toBe('');

    act(() => {
      social.refresh?.();
    });

    expect(social.publicProfileRefetch).toHaveBeenCalledOnce();
    expect(social.searchRefetch).not.toHaveBeenCalled();
  });

  it('exposes follow and unfollow actions through accessibility labels', () => {
    const { getByLabelText } = render(<SocialTab userId="me" />);

    expect(getByLabelText('Unfollow Ada Lovelace')).toBeTruthy();
  });

  it('shows a retryable error state for failed searches', () => {
    social.searchError = true;
    const { getByText, getByPlaceholderText } = render(<SocialTab userId="me" />);

    fireEvent.click(getByText('Find'));
    fireEvent.change(getByPlaceholderText('Search climbers'), { target: { value: 'ma' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });

    expect(getByText("Couldn't load climbers")).toBeTruthy();

    fireEvent.click(getByText('Try again'));
    expect(social.publicProfileRefetch).toHaveBeenCalledOnce();
    expect(social.searchRefetch).toHaveBeenCalledOnce();
  });

  // On iOS 26 the Profile tab's segmented control floats over this list. The list
  // tells the header, through a store, when its rows are under the control.
  describe('under the floating profile header', () => {
    const SCROLL_LISTENERS = [
      'onScroll',
      'onScrollBeginDrag',
      'onScrollEndDrag',
      'onMomentumScrollBegin',
      'onMomentumScrollEnd',
    ] as const;
    const scrollListTo = (scrollEdge: ScrollEdgeBackdrop, offsetY: number) =>
      scrollEdge.listProps.onScroll({ nativeEvent: { contentOffset: { x: 0, y: offsetY } } } as Parameters<
        ScrollEdgeBackdrop['listProps']['onScroll']
      >[0]);

    it("gives its list every one of the store's scroll listeners", () => {
      const scrollEdge = createScrollEdgeBackdrop();
      render(<SocialTab userId="me" scrollEdge={scrollEdge} />);

      for (const listener of SCROLL_LISTENERS) {
        expect(social.listProps?.[listener]).toBe(scrollEdge.listProps[listener]);
      }
    });

    // Under an opaque header the screen passes no store.
    it('gives its list no scroll listeners without a store', () => {
      render(<SocialTab userId="me" />);

      for (const listener of SCROLL_LISTENERS) {
        expect(social.listProps?.[listener]).toBeUndefined();
      }
    });

    it('puts the store at rest when the list goes away', () => {
      const scrollEdge = createScrollEdgeBackdrop();
      const { container, rerender } = render(<SocialTab userId="me" scrollEdge={scrollEdge} />);
      act(() => scrollListTo(scrollEdge, 400));
      expect(scrollEdge.isScrolledUnder()).toBe(true);

      // Signed out: a spinner takes the list's place.
      rerender(<SocialTab userId={undefined} scrollEdge={scrollEdge} />);

      expect(container.querySelector('[data-list]')).toBeNull();
      expect(scrollEdge.isScrolledUnder()).toBe(false);
    });
  });
});
