// @vitest-environment jsdom
// The session Logbook keeps its capsule row on screen while the feed loads,
// fails or waits for a signal, so a filter can still be changed or cleared;
// and a new filter loading behind the last results shows no refresh spinner.
import { render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  refresh: [] as Array<{ refreshing: boolean }>,
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  RefreshControl: (props: { refreshing: boolean }) => {
    captured.refresh.push(props);
    return null;
  },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: Record<string, unknown> & { refreshControl: ReactNode; ListFooterComponent: ReactNode }) => {
    return createElement('div', { 'data-testid': 'list' }, props.refreshControl, props.ListFooterComponent);
  },
}));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 100 }));
vi.mock('../../../../hooks/use-header-blur-effect', () => ({ useHeaderBlurEffect: () => 'regular' }));
vi.mock('../../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => true }));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#000', label: '#fff' }, brandColors: { primary: '#5B22F2' } }),
}));
vi.mock('../../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../LogbookView', () => ({ SignInForHistory: () => createElement('div', { 'data-testid': 'sign-in' }) }));
vi.mock('../../LogbookScreenView', () => ({ logbookScreenOptions: () => ({}) }));
vi.mock('../../LogbookLoadState', () => ({
  logbookShowsPlacard: ({ feed }: { feed: { isPending: boolean; isError: boolean } }) => feed.isPending || feed.isError,
  LogbookLoadState: () => createElement('div', { 'data-testid': 'placard' }),
  LogbookEmptyState: () => null,
}));

import type { OfflineQueryState } from '../../../../hooks/use-offline-query-state';
import type { LogbookFeedState } from '../../LogbookLoadState';
import { LogbookSessionsScreenView } from '../LogbookSessionsScreenView';

const IDLE: LogbookFeedState = { isPending: false, isError: false, isRefetching: false, isFetchingNextPage: false };
const ONLINE = { isBlocked: false, isOffline: false, reason: null } as unknown as OfflineQueryState;

function renderView(feed: LogbookFeedState, requiresSignIn = false) {
  return render(
    <LogbookSessionsScreenView
      title="Logbook"
      searchBarOptions={undefined}
      userId="climber-1"
      viewerIsOwner
      offline={ONLINE}
      feed={feed}
      requiresSignIn={requiresSignIn}
      isFiltered
      rows={[]}
      stickyHeaderIndices={[]}
      renderItem={() => null}
      controls={createElement('div', { 'data-testid': 'capsules' })}
      paddingBottom={0}
      handleRetry={vi.fn()}
      handleRefresh={vi.fn()}
      handleEndReached={vi.fn()}
      handleClearFilters={vi.fn()}
    />,
  );
}

describe('LogbookSessionsScreenView', () => {
  it('offers sign-in at the end of a guest preview', () => {
    renderView(IDLE, true);
    expect(screen.getByTestId('sign-in')).toBeTruthy();
  });

  it.each([
    ['loading', { ...IDLE, isPending: true }],
    ['failed', { ...IDLE, isError: true }],
  ])('keeps the capsules above the placard while %s', (_state, feed) => {
    renderView(feed);
    expect(screen.getByTestId('capsules')).toBeTruthy();
    expect(screen.getByTestId('placard')).toBeTruthy();
    expect(screen.queryByTestId('list')).toBeNull();
  });

  it('shows no refresh spinner while a new filter loads behind the last results', () => {
    captured.refresh.length = 0;
    renderView({ ...IDLE, isRefetching: true, isPlaceholderData: true });
    expect(captured.refresh.at(-1)?.refreshing).toBe(false);
  });

  it('shows the spinner for a pull to refresh', () => {
    captured.refresh.length = 0;
    renderView({ ...IDLE, isRefetching: true });
    expect(captured.refresh.at(-1)?.refreshing).toBe(true);
  });
});
