// @vitest-environment jsdom
// Another climber's profile as the one-scroll Profile (#8682), behind the real privacy gate: yours opens
// as your own page, a visible one as theirs, a private one keeps their name and Request to follow, and
// offline shows the placard. The bar never shows a name that is not this climber's.
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Profile = { id: string; displayName?: string; canViewActivity?: boolean; isPrivate?: boolean } | undefined;

const state = vi.hoisted(() => ({
  ownership: { known: true, own: false, viewerId: 'me' as string | undefined },
  profile: undefined as Profile,
  pending: false,
  privacy: undefined as { canViewActivity: boolean; isPrivate: boolean } | undefined,
  offline: false,
  blocked: false as boolean | undefined,
}));
const seen = vi.hoisted(() => ({
  screens: [] as Array<Record<string, unknown>>,
  options: [] as Array<Record<string, unknown>>,
  headers: [] as Array<{ profile: { id: string }; currentUserId: string | undefined }>,
}));

vi.mock('react-native', () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  ScrollView: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({
  useNavigation: () => ({ setOptions: (options: Record<string, unknown>) => seen.options.push(options) }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => true }));
vi.mock('../../../hooks/use-profile-share-options', () => ({
  useProfileShareOptions: ({ userId }: { userId?: string }) => ({
    url: userId ? `https://boardsesh.com/profile/${userId}` : undefined,
  }),
}));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isBlocked: state.offline, reason: state.offline ? 'device_offline' : null }),
}));
vi.mock('../../../lib/graphql/hooks/use-social', () => ({
  usePublicProfile: () => ({
    data: state.profile,
    isPending: state.pending,
    isError: false,
    status: state.pending ? 'pending' : 'success',
    fetchStatus: 'idle',
    refetch: vi.fn(),
  }),
}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  useProfilePrivacy: () => ({ data: state.privacy, isLoading: false, refetch: vi.fn() }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { background: '#000' } }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../ShareIconButton', () => ({ ShareIconButton: () => null }));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => createElement('p', null, title),
}));
vi.mock('../../../lib/user-blocks/use-blocked-users', () => ({ useIsBlocked: () => state.blocked }));
vi.mock('../../user-blocks/BlockedProfile', () => ({ BlockedProfile: () => createElement('p', null, 'blocked') }));
vi.mock('../../user-blocks/use-block-climber', () => ({ useBlockClimber: () => ({}) }));
vi.mock('../../user-reports/use-report-climber', () => ({
  useReportClimber: () => ({ open: () => {}, sheet: createElement('p', null, 'report sheet') }),
}));
vi.mock('../../AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../../theme/top-bar', () => ({}));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../OfflineState', () => ({ OfflineState: () => createElement('p', null, 'offline') }));
vi.mock('../../you/ProfileBetaShelf', () => ({
  ProfileBetaShelf: ({ userId, restrictedProfile }: { userId: string; restrictedProfile?: boolean }) =>
    createElement('p', null, restrictedProfile ? `beta for ${userId}` : 'follower shelf'),
}));
vi.mock('../../you/PublicProfileHeaderBlock', () => ({
  PublicProfileHeaderBlock: (props: { profile: { id: string }; currentUserId: string | undefined }) => {
    seen.headers.push(props);
    return createElement('p', null, 'header');
  },
}));
vi.mock('../ProfileSummarySkeleton', () => ({ ProfileSummarySkeleton: () => createElement('p', null, 'skeleton') }));
vi.mock('../use-profile-ownership', () => ({ useProfileOwnership: () => state.ownership }));
vi.mock('../ProfileScreen', () => ({
  ProfileScreen: (props: Record<string, unknown>) => {
    seen.screens.push(props);
    return createElement('p', null, 'profile');
  },
}));

import { PublicProfileSummaryScreen } from '../PublicProfileSummaryScreen';

const PRIYA = { id: 'priya', displayName: 'Priya', canViewActivity: true, isPrivate: false };

beforeEach(() => {
  state.ownership = { known: true, own: false, viewerId: 'me' };
  state.profile = PRIYA;
  state.pending = false;
  state.privacy = { canViewActivity: true, isPrivate: false };
  state.offline = false;
  state.blocked = false;
  seen.screens = [];
  seen.options = [];
  seen.headers = [];
});

afterEach(cleanup);

describe('PublicProfileSummaryScreen', () => {
  it("opens someone else's profile as theirs, with Follow from the viewer", () => {
    const { getByText } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('profile')).toBeTruthy();
    expect(seen.screens.at(-1)).toMatchObject({ userId: 'priya', mode: 'other', currentUserId: 'me', topInset: 0 });
  });

  it('opens your own profile as your own page, named in the hero, without asking the gate', () => {
    state.ownership = { known: true, own: true, viewerId: 'priya' };
    // Your own page opens even with your profile private.
    state.privacy = { canViewActivity: false, isPrivate: true };
    render(<PublicProfileSummaryScreen userId="priya" />);
    expect(seen.screens.at(-1)).toMatchObject({ userId: 'priya', mode: 'self', identityInHero: true });
  });

  it('keeps the name and Request to follow over the lock on a private profile, and asks for no summary', () => {
    state.privacy = { canViewActivity: false, isPrivate: true };
    const { getByText } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('header')).toBeTruthy();
    expect(getByText('privacy.privateAccount')).toBeTruthy();
    expect(getByText('beta for priya')).toBeTruthy();
    expect(seen.headers.at(-1)).toMatchObject({ profile: { id: 'priya' }, currentUserId: 'me' });
    expect(seen.screens).toEqual([]);
  });

  it('is about the block, and nothing of theirs, for a climber they blocked', () => {
    state.blocked = true;
    // The server answers like for a private profile. That one has a Follow button.
    state.privacy = { canViewActivity: false, isPrivate: true };
    const { getByText, queryByText } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('blocked')).toBeTruthy();
    expect(queryByText('beta for priya')).toBeNull();
    expect([seen.headers, seen.screens]).toEqual([[], []]);
  });

  it('keeps the same report sheet up when the page turns into the one about the block', () => {
    const { getByText, rerender } = render(<PublicProfileSummaryScreen userId="priya" />);
    const sheet = getByText('report sheet');
    state.blocked = true;
    state.privacy = { canViewActivity: false, isPrivate: false };
    rerender(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('blocked')).toBeTruthy();
    expect(getByText('report sheet')).toBe(sheet);
  });

  it('does not call a profile private before it knows whether they blocked it', () => {
    state.blocked = undefined;
    state.privacy = { canViewActivity: false, isPrivate: true };
    const { getByText, queryByText, rerender } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('skeleton')).toBeTruthy();
    expect(queryByText('privacy.privateAccount')).toBeNull();
    // One that is open to them can't be blocked, so it does not wait.
    state.privacy = { canViewActivity: true, isPrivate: false };
    rerender(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('profile')).toBeTruthy();
  });

  it('keeps activity closed when only the public profile has loaded', () => {
    state.privacy = undefined;
    const { getByText } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('mobile.profile.errorTitle')).toBeTruthy();
    expect(seen.screens).toEqual([]);
  });

  it('shows the offline placard instead of a spinner that never ends', () => {
    state.offline = true;
    state.profile = undefined;
    state.pending = true;
    const { getByText } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('offline')).toBeTruthy();
    expect(seen.screens).toEqual([]);
  });

  it('draws the page skeleton, not a spinner, while it works out whose profile this is', () => {
    state.ownership = { known: false, own: false, viewerId: undefined };
    const { getByText } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(getByText('skeleton')).toBeTruthy();
    state.ownership = { known: true, own: false, viewerId: 'me' };
    state.pending = true;
    state.profile = undefined;
    const second = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(second.getAllByText('skeleton').length).toBeGreaterThan(0);
  });

  it('names no one in the bar until this climber has answered, and hides the title the hero repeats', () => {
    state.profile = undefined;
    state.pending = true;
    const { rerender } = render(<PublicProfileSummaryScreen userId="priya" />);
    expect(seen.options.at(-1)).toMatchObject({
      title: 'mobile.profile.title',
      headerTitleStyle: { color: 'transparent' },
      headerTransparent: false,
      headerRight: undefined,
    });

    state.profile = PRIYA;
    state.pending = false;
    rerender(<PublicProfileSummaryScreen userId="priya" />);
    expect(seen.options.at(-1)).toMatchObject({ title: 'Priya' });
    expect(seen.options.at(-1)?.headerRight).toBeTypeOf('function');
  });
});
