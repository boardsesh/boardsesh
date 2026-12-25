// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicUserProfile } from '@boardsesh/shared-schema';

const app = vi.hoisted(() => ({
  asked: [] as { title: string; message?: string }[],
  answers: [] as boolean[],
  told: [] as string[],
  account: 1,
  headers: [] as { profile: { canViewActivity?: boolean }; canFollow?: boolean }[],
}));
const server = vi.hoisted(() => ({ blockedUsers: vi.fn(), unblockUser: vi.fn(), blockUser: vi.fn() }));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/user-blocks/user-block-requests', () => server);
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async (question: { title: string }) => {
    app.asked.push(question);
    return app.answers.shift() ?? false;
  },
  useChoose:
    () =>
    async ({ title }: { title: string }) =>
      void app.told.push(title),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../theme/top-bar', () => ({ topBarFor: () => ({ nativeBarGlyphFrame: 44 }) }));
// What the report does has a test of its own (user-reports/__tests__/report-from-a-profile.test.tsx).
vi.mock('../../user-reports/use-report-climber', () => ({ useReportClimber: () => ({ open: () => {}, sheet: null }) }));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ accessibilityLabel, actions, onSelectIndex }: MenuProps) => (
    <div role="group" aria-label={accessibilityLabel}>
      {actions.map(({ label }, index) => (
        <button key={label} onClick={() => onSelectIndex(index)}>
          {label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../ShareIconButton', () => ({ ShareIconButton: () => <button>Share</button> }));
vi.mock('../../you/PublicProfileHeaderBlock', () => ({
  PublicProfileHeaderBlock: (header: (typeof app.headers)[number]) => void app.headers.push(header),
}));

import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { useProfileHeaderActions } from '../../profile/ProfileHeaderActions';
import { BlockedProfile } from '../BlockedProfile';

type MenuProps = {
  accessibilityLabel: string;
  actions: { label: string }[];
  onSelectIndex: (index: number) => void;
};
type Options = Parameters<typeof useProfileHeaderActions>[0];

const SAM = { id: 'sam', displayName: 'Sam' };
const BLOCKED = { ...SAM, avatarUrl: null, blockedAt: '2026-12-20T10:00:00.000Z' };
const noLink = { url: undefined } as unknown as Options['share'];
const link = { url: 'https://www.boardsesh.com/crusher/sam' } as unknown as Options['share'];
/** Long enough for an answer to come in, and for the query to tell the page about it. */
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
const buttons = () => screen.queryAllByRole('button').map((each) => each.textContent);
const tap = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};

function Bar(options: Options) {
  return useProfileHeaderActions(options).headerRight?.() ?? <p>nothing in the bar</p>;
}
async function show(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
  await settled();
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, { asked: [], answers: [], told: [], account: 1, headers: [] });
  server.blockedUsers.mockResolvedValue([]);
  server.blockUser.mockResolvedValue(true);
  server.unblockUser.mockResolvedValue(true);
  goneVideos.clear();
});
afterEach(cleanup);

describe('the ⋯ on a profile', () => {
  it.each([
    ['somebody else’s, with a link to share', SAM, 'me', link, ['Share', 'Report Sam', 'Block Sam']],
    ['somebody else’s private one', SAM, 'me', noLink, ['Report Sam', 'Block Sam']],
    ['their own', SAM, 'sam', link, ['Share']],
    ['anyone’s, signed out', SAM, undefined, link, ['Share']],
    ['one that is still loading', undefined, 'me', noLink, []],
  ])('on %s', async (_whose, profile, viewerId, share, expected) => {
    await show(<Bar profile={profile} viewerId={viewerId} share={share} />);
    expect(buttons()).toEqual(expected);
    // With nothing in it, the bar would draw an empty button.
    expect(screen.queryByText('nothing in the bar') !== null).toBe(expected.length === 0);
  });

  it('asks first, blocks, and turns into Unblock', async () => {
    app.answers = [true];
    await show(<Bar profile={SAM} viewerId="me" share={noLink} />);
    server.blockedUsers.mockResolvedValue([BLOCKED]);
    await tap('Block Sam');
    expect(app.asked).toEqual([
      expect.objectContaining({
        title: 'Block Sam?',
        message: "You won't see each other's videos, comments or profiles. Sam isn't told.",
      }),
    ]);
    expect(server.blockUser).toHaveBeenCalledWith('sam');
    expect([buttons(), goneVideos.get().has('sam')]).toEqual([['Report Sam', 'Unblock Sam'], true]);
    // The page under it says so already.
    expect(app.told).toEqual([]);
  });

  it('does nothing until they are sure', async () => {
    await show(<Bar profile={SAM} viewerId="me" share={noLink} />);
    await tap('Block Sam');
    expect(server.blockUser).not.toHaveBeenCalled();
  });

  it('says why, and does not ask again, when trying again can’t help', async () => {
    const code = 'BLOCK_LIMIT_REACHED';
    const errors = [{ message: code, extensions: { code } }];
    server.blockUser.mockRejectedValue(Object.assign(new Error(code), { response: { status: 200, errors } }));
    app.answers = [true, true];
    await show(<Bar profile={SAM} viewerId="me" share={noLink} />);
    await tap('Block Sam');
    expect([app.asked.length, app.told]).toEqual([1, ['You can block up to 1,000 climbers. Unblock one first.']]);
  });

  it('blocks nobody for an account that signed out while it asked', async () => {
    app.answers = [true];
    await show(<Bar profile={SAM} viewerId="me" share={noLink} />);
    fireEvent.click(screen.getByRole('button', { name: 'Block Sam' }));
    app.account = 2;
    await settled();
    expect(server.blockUser).not.toHaveBeenCalled();
  });
});

describe('the page of a climber they blocked', () => {
  const profile = { ...SAM, canViewActivity: true, followerCount: 12 } as unknown as PublicUserProfile;

  it('says who it is, without their numbers and without Follow', async () => {
    await show(<BlockedProfile profile={profile} />);
    expect(app.headers.at(-1)).toMatchObject({
      profile: { displayName: 'Sam', canViewActivity: false },
      canFollow: false,
    });
    expect(document.body.textContent).toContain('You blocked Sam');
  });

  it('unblocks with one tap', async () => {
    await show(<BlockedProfile profile={profile} />);
    await tap('Unblock Sam');
    expect([server.unblockUser.mock.calls, app.asked]).toEqual([[['sam']], []]);
  });

  it('says so when that did not work', async () => {
    server.unblockUser.mockRejectedValue(new Error('offline'));
    await show(<BlockedProfile profile={profile} />);
    await tap('Unblock Sam');
    expect(app.told).toEqual(["That didn't work. Try again."]);
  });
});
