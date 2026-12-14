import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const mockStorage = new Map<string, string>();

vi.mock('react-native-mmkv', () => {
  const createMockInstance = () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => void mockStorage.set(key, value),
    remove: (key: string) => void mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  });
  return { createMMKV: vi.fn(() => createMockInstance()) };
});

const { getSetting, resetAllSettings } = await import('../../../settings');
const {
  decideMoonBoardImportInvite,
  hasSeenMoonBoardImportInvite,
  markMoonBoardImportInviteSeen,
  MOONBOARD_IMPORT_INVITE_SEEN_LIMIT,
  withMoonBoardImportInviteSeen,
} = await import('../moonboard-import-invite');
type Input = Parameters<typeof decideMoonBoardImportInvite>[0];

const eligible: Input = {
  ready: true,
  enabled: true,
  signedIn: true,
  userId: 'user-1',
  activeBoardIsMoonboard: true,
  seen: false,
  onTabs: true,
  launchedByDeepLink: false,
  firstBoardPickerShown: false,
  onboardingSeen: true,
  status: { linked: false, importOpen: true, import: null },
  logbookOffer: 'off',
};

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
});

describe('decideMoonBoardImportInvite', () => {
  it('waits for the "bring your logbook" verdict while that flag is on', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, logbookOffer: 'pending' })).toBe('wait');
  });

  it('stands aside for the launch when the logbook page opened instead', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, logbookOffer: 'shown' })).toBe('none');
  });

  it('runs as before once the logbook page passes on this launch', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, logbookOffer: 'none' })).toBe('show');
  });

  it('shows the invite to a signed-in climber on a MoonBoard with the flag on who has not seen it', () => {
    expect(decideMoonBoardImportInvite(eligible)).toBe('show');
  });

  it('never shows it while the flag is off, whatever else is true', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, enabled: false })).toBe('wait');
  });

  it('never shows it to a signed-out climber', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, signedIn: false, userId: undefined })).toBe('wait');
  });

  it('waits for a MoonBoard: a climber can switch to one later in the launch', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, activeBoardIsMoonboard: false })).toBe('wait');
  });

  it('shows it once: an account that has seen it is not asked again', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, seen: true })).toBe('none');
  });

  it('waits until launch, the profile and the status are in', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, ready: false })).toBe('wait');
    expect(decideMoonBoardImportInvite({ ...eligible, userId: undefined })).toBe('wait');
    expect(decideMoonBoardImportInvite({ ...eligible, onboardingSeen: undefined })).toBe('wait');
    expect(decideMoonBoardImportInvite({ ...eligible, status: undefined })).toBe('wait');
  });

  it('waits while something else is on top of the tabs', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, onTabs: false })).toBe('wait');
  });

  it('skips a launch that opened a link, and a first launch with the walkthrough', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, launchedByDeepLink: true })).toBe('none');
    expect(decideMoonBoardImportInvite({ ...eligible, onboardingSeen: false })).toBe('none');
  });

  it('skips a launch that showed the first-board picker, without recording it as seen', () => {
    // A new account that just picked a MoonBoard there is asked next launch.
    expect(decideMoonBoardImportInvite({ ...eligible, firstBoardPickerShown: true })).toBe('none');
  });

  it('skips the launch when the status cannot be read, without recording it as seen', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, status: null })).toBe('none');
  });

  it('skips while the backend is closed, even for an account that linked, and records nothing', () => {
    // The app flag can be on ahead of the backend (a tester override, a cohort).
    expect(
      decideMoonBoardImportInvite({ ...eligible, status: { linked: false, importOpen: false, import: null } }),
    ).toBe('none');
    expect(
      decideMoonBoardImportInvite({ ...eligible, status: { linked: true, importOpen: false, import: null } }),
    ).toBe('none');
  });

  it('records an account that already linked or asked elsewhere as seen without showing it', () => {
    expect(decideMoonBoardImportInvite({ ...eligible, status: { linked: true, importOpen: true, import: null } })).toBe(
      'already-acted',
    );
    expect(
      decideMoonBoardImportInvite({
        ...eligible,
        status: {
          linked: false,
          importOpen: true,
          import: {
            requestId: 'request-1',
            status: 'cancelled',
            requestedAt: '2026-12-01T10:00:00.000Z',
            completedAt: null,
            reason: null,
          },
        },
      }),
    ).toBe('already-acted');
  });
});

describe('the seen record', () => {
  it('is empty on a fresh install', () => {
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('records each account once, newest last, and survives a re-read', () => {
    markMoonBoardImportInviteSeen('user-1');
    markMoonBoardImportInviteSeen('user-2');
    markMoonBoardImportInviteSeen('user-1');
    const seenBy = getSetting('moonboardImportInviteSeenBy');
    expect(seenBy).toEqual(['user-2', 'user-1']);
    expect(hasSeenMoonBoardImportInvite(seenBy, 'user-1')).toBe(true);
    expect(hasSeenMoonBoardImportInvite(seenBy, 'user-3')).toBe(false);
  });

  it('is per account: another climber on the same install is still invited', () => {
    markMoonBoardImportInviteSeen('user-1');
    const seen = hasSeenMoonBoardImportInvite(getSetting('moonboardImportInviteSeenBy'), 'user-2');
    expect(decideMoonBoardImportInvite({ ...eligible, userId: 'user-2', seen })).toBe('show');
  });

  it('keeps only the newest accounts', () => {
    const many = Array.from({ length: MOONBOARD_IMPORT_INVITE_SEEN_LIMIT }, (_, index) => `user-${index}`);
    const next = withMoonBoardImportInviteSeen(many, 'user-new');
    expect(next).toHaveLength(MOONBOARD_IMPORT_INVITE_SEEN_LIMIT);
    expect(next[0]).toBe('user-1');
    expect(next.at(-1)).toBe('user-new');
  });
});
