// @vitest-environment jsdom
//
// Share on a playlist (#8387): what the message says, and Share on the owner's
// private playlist, which asks to make it public (through the edit sheet's
// write) before the share sheet opens. The share sheet itself is
// `lib/share-link` (iOS gets message + url, Android one joined text); its own
// test covers the platform split.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';

type Settings = { enabled: boolean; isPrivate: boolean; privacyRevision: number } | undefined;

const ctrl = vi.hoisted(() => ({
  settings: undefined as Settings,
  confirmAnswer: true,
  confirm: vi.fn(),
  setAudience: vi.fn(),
  refetchSettings: vi.fn(),
  updatePlaylist: vi.fn(),
  shareLink: vi.fn(),
  prewarm: vi.fn(),
  track: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('react-i18next', async () => {
  const i18next = (await import('i18next')).default;
  const playlists = (await import('@boardsesh/i18n/locales/en-US/playlists.json')).default;
  const boards = (await import('@boardsesh/i18n/locales/en-US/boards.json')).default;
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { playlists, boards } },
    interpolation: { escapeValue: false },
  });
  return { useTranslation: (ns: string) => ({ t: instance.getFixedT('en-US', ns) }) };
});
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../GlassIconButton', () => ({
  GlassIconButton: ({ onPress, accessibilityLabel }: { onPress: () => void; accessibilityLabel: string }) =>
    createElement('button', { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel }),
}));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { label: '#000', fill: '#eee' } }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: ctrl.showToast }) }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async (options: unknown) => {
    ctrl.confirm(options);
    return ctrl.confirmAnswer;
  },
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: ctrl.track }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../../lib/share-link', () => ({ shareLink: ctrl.shareLink }));
vi.mock('../../../lib/share-prewarm', () => ({
  prewarmShareCaches: ctrl.prewarm,
  buildPlaylistOgImageUrl: (uuid: string) => `https://ws.boardsesh.com/og/playlist?uuid=${uuid}`,
}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: ctrl.settings, refetch: ctrl.refetchSettings }),
  useSetContentAudience: () => ({ mutateAsync: ctrl.setAudience }),
}));
vi.mock('@boardsesh/playlists-react', () => ({
  usePlaylistMutations: () => ({ updatePlaylist: ctrl.updatePlaylist }),
}));

import { PlaylistShareButton } from '../PlaylistShareButton';

const URL = 'https://www.boardsesh.com/playlists/p-1';
const MESSAGE = 'Tuesday power: 14 climbs, V3–V5, Kilter Original';

function makePlaylist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: '1',
    uuid: 'p-1',
    boardType: 'kilter',
    layoutId: 1,
    layoutName: 'Kilter Board Original',
    name: 'Tuesday power',
    isPublic: false,
    climbCount: 14,
    createdAt: '',
    updatedAt: '',
    followerCount: 0,
    isFollowedByMe: false,
    isPinnedByMe: false,
    userRole: 'owner',
    gradeSummary: { gradedClimbCount: 14, p10Difficulty: 16, p90Difficulty: 20 },
    ...overrides,
  };
}

function renderButton(playlist: Playlist, isOwner: boolean) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(['playlist', playlist.uuid], playlist);
  const view = render(
    <QueryClientProvider client={queryClient}>
      <PlaylistShareButton playlist={playlist} isOwner={isOwner} />
    </QueryClientProvider>,
  );
  const tap = () => fireEvent.click(view.getByRole('button', { name: 'Share playlist' }));
  return { ...view, queryClient, tap };
}

beforeEach(() => {
  vi.clearAllMocks();
  ctrl.settings = { enabled: true, isPrivate: false, privacyRevision: 7 };
  ctrl.confirmAnswer = true;
  ctrl.shareLink.mockResolvedValue('shared');
  ctrl.prewarm.mockResolvedValue(undefined);
  ctrl.setAudience.mockResolvedValue(true);
  ctrl.refetchSettings.mockResolvedValue({ data: undefined });
});
afterEach(cleanup);

describe('a public playlist', () => {
  it('opens the share sheet at once with what is in it, for anyone', async () => {
    const { tap } = renderButton(makePlaylist({ isPublic: true, userRole: 'viewer' }), false);
    tap();
    await waitFor(() => expect(ctrl.shareLink).toHaveBeenCalledWith({ url: URL, message: MESSAGE }));
    expect(ctrl.confirm).not.toHaveBeenCalled();
    expect(ctrl.track).toHaveBeenCalledWith('Playlist Shared', {
      playlistUuid: 'p-1',
      method: 'share',
      madePublic: false,
    });
    expect(ctrl.prewarm).toHaveBeenCalledWith(URL, 'https://ws.boardsesh.com/og/playlist?uuid=p-1');
  });
});

describe("someone else's private playlist", () => {
  it('has no Share at all', () => {
    const { queryByRole } = renderButton(makePlaylist({ userRole: 'viewer' }), false);
    expect(queryByRole('button')).toBeNull();
  });
});

describe("the owner's private playlist", () => {
  it('asks in one line, makes it public through the privacy write, then shares', async () => {
    const { tap, queryClient } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.shareLink).toHaveBeenCalledWith({ url: URL, message: MESSAGE }));
    expect(ctrl.confirm).toHaveBeenCalledWith({
      title: 'Make it public to share the link',
      message: undefined,
      confirmLabel: 'Make public and share',
      cancelLabel: 'Cancel',
    });
    expect(ctrl.setAudience).toHaveBeenCalledWith({
      entityType: 'playlist',
      entityId: 'p-1',
      audience: 'public',
      privacyRevision: 7,
    });
    expect(ctrl.updatePlaylist).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Playlist>(['playlist', 'p-1'])?.isPublic).toBe(true);
    expect(ctrl.track).toHaveBeenCalledWith('Playlist Made Public', { source: 'share', boardType: 'kilter' });
    expect(ctrl.track).toHaveBeenCalledWith('Playlist Shared', {
      playlistUuid: 'p-1',
      method: 'share',
      madePublic: true,
    });
    // Public first, then the share: the link opens by the time anyone taps it.
    expect(ctrl.setAudience.mock.invocationCallOrder[0]).toBeLessThan(ctrl.shareLink.mock.invocationCallOrder[0]);
  });

  it('tells a private account its name goes public too', async () => {
    ctrl.settings = { enabled: true, isPrivate: true, privacyRevision: 7 };
    const { tap } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.shareLink).toHaveBeenCalled());
    expect(ctrl.confirm).toHaveBeenCalledTimes(1);
    expect(ctrl.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Your account is private. This playlist and your name will be public, and it can show in Discover.',
      }),
    );
  });

  it('never flips it silently: Cancel leaves it private and opens nothing', async () => {
    ctrl.confirmAnswer = false;
    const { tap, queryClient } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.confirm).toHaveBeenCalled());
    await Promise.resolve();
    expect(ctrl.setAudience).not.toHaveBeenCalled();
    expect(ctrl.updatePlaylist).not.toHaveBeenCalled();
    expect(ctrl.shareLink).not.toHaveBeenCalled();
    expect(ctrl.track).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Playlist>(['playlist', 'p-1'])?.isPublic).toBe(false);
  });

  it("uses the edit sheet's public switch while the privacy controls are off, with the explicit public choice", async () => {
    ctrl.settings = { enabled: false, isPrivate: false, privacyRevision: 7 };
    ctrl.updatePlaylist.mockResolvedValue(makePlaylist({ isPublic: true }));
    const { tap } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.shareLink).toHaveBeenCalled());
    // A bare isPublic leaves a private account's playlist followers-only, and
    // the shared link would not open for anyone else.
    expect(ctrl.updatePlaylist).toHaveBeenCalledWith({
      playlistId: 'p-1',
      isPublic: true,
      privacy: { audience: 'public', privacyRevision: 7 },
    });
    expect(ctrl.setAudience).not.toHaveBeenCalled();
  });

  it('reads unreadable settings again on the tap, and warns the private account they name', async () => {
    ctrl.settings = undefined;
    ctrl.refetchSettings.mockResolvedValue({ data: { enabled: true, isPrivate: true, privacyRevision: 9 } });
    const { tap } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.shareLink).toHaveBeenCalled());
    expect(ctrl.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Your account is private.') }),
    );
    expect(ctrl.setAudience).toHaveBeenCalledWith(expect.objectContaining({ audience: 'public', privacyRevision: 9 }));
  });

  it('writes nothing and opens nothing while the settings cannot be read', async () => {
    ctrl.settings = undefined;
    const { tap } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.showToast).toHaveBeenCalledWith("Couldn't make it public. Try again.", 'error'));
    expect(ctrl.confirm).not.toHaveBeenCalled();
    expect(ctrl.setAudience).not.toHaveBeenCalled();
    expect(ctrl.updatePlaylist).not.toHaveBeenCalled();
    expect(ctrl.shareLink).not.toHaveBeenCalled();
  });

  it('says so and opens nothing when the write fails', async () => {
    ctrl.setAudience.mockRejectedValue(new Error('offline'));
    const { tap } = renderButton(makePlaylist(), true);
    tap();
    await waitFor(() => expect(ctrl.showToast).toHaveBeenCalledWith("Couldn't make it public. Try again.", 'error'));
    expect(ctrl.shareLink).not.toHaveBeenCalled();
    expect(ctrl.track).not.toHaveBeenCalledWith('Playlist Made Public', expect.anything());
  });
});
