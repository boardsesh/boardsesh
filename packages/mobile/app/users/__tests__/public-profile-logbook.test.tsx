// @vitest-environment jsdom
//
// The Logbook saves its filters only on your own logbook, and reads that choice
// once at mount. On your own public profile `isSelf` turns true only after your
// profile loads, so the screen must remount the Logbook on that flip rather
// than hand a mounted one a new `viewerIsOwner`.
import { act, render } from '@testing-library/react';
import { createElement, useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const profileState = vi.hoisted(() => ({
  currentUserId: undefined as string | undefined,
  isPrivate: undefined as boolean | undefined,
  isBlocked: false,
  missingPrivacy: false,
  retryProfile: vi.fn(),
  retryPrivacy: vi.fn(),
  setOptions: vi.fn(),
  useYouProfileData: vi.fn(),
}));
const segment = vi.hoisted(() => ({ onSelect: null as null | ((key: string) => void) }));
const logbookTab = vi.hoisted(() => ({
  mounts: [] as boolean[],
  latestViewerIsOwner: undefined as boolean | undefined,
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ userId: 'climber-1' }),
  useNavigation: () => ({ setOptions: profileState.setOptions }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../src/lib/graphql/hooks/use-privacy', () => ({
  useProfilePrivacy: () => ({
    data: profileState.missingPrivacy
      ? undefined
      : {
          isPrivate: profileState.isPrivate,
          canViewActivity: !profileState.isPrivate,
        },
    refetch: profileState.retryPrivacy,
  }),
}));
vi.mock('../../../src/components/ShareIconButton', () => ({ ShareIconButton: () => null }));
vi.mock('../../../src/lib/graphql/hooks', () => ({
  useProfile: () => ({ data: profileState.currentUserId ? { id: profileState.currentUserId } : undefined }),
  usePublicProfile: () => ({
    data: { id: 'climber-1', displayName: 'Alex' },
    isPending: false,
    isError: false,
    status: 'success',
    fetchStatus: 'idle',
    refetch: profileState.retryProfile,
  }),
  useYouProfileData: profileState.useYouProfileData,
}));
vi.mock('../../../src/hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isBlocked: false, reason: undefined }),
}));
vi.mock('../../../src/providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../src/theme/tokens', () => ({ spacing: {} }));
vi.mock('../../../src/components/Text', () => ({ Text: () => null }));
vi.mock('../../../src/components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../src/components/ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../src/components/Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../../src/components/OfflineState', () => ({ OfflineState: () => null }));
vi.mock('../../../src/components/SegmentedControl', () => ({
  SegmentedControl: ({ onSelect }: { onSelect: (key: string) => void }) => {
    segment.onSelect = onSelect;
    return null;
  },
}));
vi.mock('../../../src/components/you/PublicProfileHeaderBlock', () => ({ PublicProfileHeaderBlock: () => null }));
vi.mock('../../../src/lib/user-blocks/use-blocked-users', () => ({ useIsBlocked: () => profileState.isBlocked }));
vi.mock('../../../src/components/user-blocks/BlockedProfile', () => ({
  BlockedProfile: () => createElement('p', null, 'blocked'),
}));
vi.mock('../../../src/components/user-reports/use-report-climber', () => ({
  useReportClimber: () => ({ open: () => {}, sheet: createElement('p', null, 'report sheet') }),
}));
vi.mock('../../../src/components/user-blocks/use-block-climber', () => ({ useBlockClimber: () => ({}) }));
vi.mock('../../../src/components/AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../../src/theme/top-bar', () => ({}));
vi.mock('../../../src/components/you/ProgressTab', () => ({ ProgressTab: () => null }));
vi.mock('../../../src/components/you/SessionsTab', () => ({ SessionsTab: () => null }));
vi.mock('../../../src/components/you/ProfileClimbsTab', () => ({ ProfileClimbsTab: () => null }));
vi.mock('../../../src/components/you/LogbookTab', () => ({
  LogbookTab: ({ viewerIsOwner }: { viewerIsOwner: boolean }) => {
    logbookTab.latestViewerIsOwner = viewerIsOwner;
    // The initializer runs once per mount, so a prop change is not a mount.
    useState(() => logbookTab.mounts.push(viewerIsOwner));
    return null;
  },
}));

// The tabbed profile, the flag off (the one-scroll one has its own test).
vi.mock('../../../src/lib/profile-summary/use-profile-summary-choice', () => ({
  useProfileSummaryChoice: () => false,
}));
vi.mock('../../../src/components/profile/PublicProfileSummaryScreen', () => ({
  PublicProfileSummaryScreen: () => null,
  PrivateProfile: ({ showPublicVideos }: { showPublicVideos: boolean }) =>
    createElement('p', null, showPublicVideos ? 'public videos' : 'private'),
}));

import PublicProfileScreen from '../[userId]/index';

beforeEach(() => {
  profileState.currentUserId = undefined;
  profileState.isPrivate = undefined;
  profileState.isBlocked = false;
  profileState.missingPrivacy = false;
  profileState.setOptions.mockClear();
  segment.onSelect = null;
  logbookTab.mounts = [];
  logbookTab.latestViewerIsOwner = undefined;
});

describe('PublicProfileScreen Logbook', () => {
  it('adds Share only after public visibility resolves and removes it for private profiles', () => {
    const view = render(createElement(PublicProfileScreen));
    expect(profileState.setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ headerRight: undefined }));
    profileState.isPrivate = false;
    view.rerender(createElement(PublicProfileScreen));
    expect(profileState.setOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ headerRight: expect.any(Function) }),
    );
    profileState.isPrivate = true;
    view.rerender(createElement(PublicProfileScreen));
    expect(profileState.setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ headerRight: undefined }));
  });

  it('waits for a privacy decision and retries both reads when it is missing', () => {
    profileState.missingPrivacy = true;
    const view = render(createElement(PublicProfileScreen));
    expect(profileState.useYouProfileData).toHaveBeenLastCalledWith(undefined);
    expect(segment.onSelect).toBeNull();
    view.getByRole('button', { name: 'mobile.social.retry' }).click();
    expect(profileState.retryProfile).toHaveBeenCalledOnce();
    expect(profileState.retryPrivacy).toHaveBeenCalledOnce();
  });

  it('shows public beta without asking for private progress or mounting the logbook', () => {
    profileState.isPrivate = true;
    const view = render(createElement(PublicProfileScreen));
    expect(view.getByText('public videos')).toBeTruthy();
    expect(profileState.useYouProfileData).toHaveBeenLastCalledWith(undefined);
    expect(logbookTab.mounts).toEqual([]);
    profileState.isBlocked = true;
    view.rerender(createElement(PublicProfileScreen));
    expect(view.queryByText('public videos')).toBeNull();
  });

  it('remounts the Logbook as your own once your profile loads', () => {
    const view = render(createElement(PublicProfileScreen));
    act(() => segment.onSelect?.('logbook'));
    expect(logbookTab.mounts).toEqual([false]);

    profileState.currentUserId = 'climber-1';
    view.rerender(createElement(PublicProfileScreen));
    expect(logbookTab.mounts).toEqual([false, true]);
    expect(logbookTab.latestViewerIsOwner).toBe(true);
  });

  it("keeps someone else's Logbook mounted as it is", () => {
    const view = render(createElement(PublicProfileScreen));
    act(() => segment.onSelect?.('logbook'));
    profileState.currentUserId = 'someone-else';
    view.rerender(createElement(PublicProfileScreen));
    expect(logbookTab.mounts).toEqual([false]);
    expect(logbookTab.latestViewerIsOwner).toBe(false);
  });
});

it('keeps the same report sheet up when the page turns into the one about the block', () => {
  const view = render(createElement(PublicProfileScreen));
  const sheet = view.getByText('report sheet');
  profileState.isBlocked = true;
  view.rerender(createElement(PublicProfileScreen));
  expect(view.getByText('blocked')).toBeTruthy();
  expect(view.getByText('report sheet')).toBe(sheet);
});
