// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ isOffline: false, said: [] as string[], titles: [] as unknown[] }));
const server = vi.hoisted(() => ({ blockedUsers: vi.fn(), unblockUser: vi.fn(), blockUser: vi.fn() }));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-router', () => ({
  Stack: { Screen: ({ options }: { options: { title: string } }) => void app.titles.push(options.title) },
}));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: ({ isError }: { isError: boolean }) => ({ isBlocked: isError, reason: 'server' }),
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: (words: string) => app.said.push(words) }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/user-blocks/user-block-requests', () => server);
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../ListRow', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ListRow);
vi.mock('../../OfflineState', () => ({ OfflineState: () => <p>could not load</p> }));
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { BlockedClimbersScreen } from '../BlockedClimbersScreen';

const blockedAt = '2026-12-20T10:00:00.000Z';
const SAM = { id: 'sam', displayName: 'Sam', avatarUrl: null, blockedAt };
const NAMELESS = { id: 'nobody', displayName: null, avatarUrl: null, blockedAt };
/** Long enough for an answer to come in, and for the query to tell the page about it. */
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const text = () => document.body.textContent ?? '';

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <BlockedClimbersScreen />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('progressbar')).toBeDefined();
  await settled();
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, { isOffline: false, said: [], titles: [] });
  server.blockedUsers.mockResolvedValue([SAM, NAMELESS]);
  server.unblockUser.mockResolvedValue(true);
  goneVideos.clear();
});
afterEach(cleanup);

describe('Settings › Privacy › Blocked climbers', () => {
  it('has a row with Unblock for each of them, also for one without a name', async () => {
    await open();
    expect(app.titles).toContain('Blocked climbers');
    expect([button('Unblock Sam').disabled, button('Unblock this climber').disabled]).toEqual([false, false]);
    expect(text()).toContain("If you followed each other, unblocking doesn't bring that back.");
  });

  it('unblocks with one tap, says so, and lets their videos back in', async () => {
    goneVideos.hide(['sam']);
    await open();
    server.blockedUsers.mockResolvedValue([NAMELESS]);
    fireEvent.click(button('Unblock Sam'));
    // One at a time: the list is about to be another one.
    expect(button('Unblock this climber').disabled).toBe(true);
    await settled();
    expect(server.unblockUser).toHaveBeenCalledWith('sam');
    expect(text()).not.toContain('Sam');
    expect([app.said, goneVideos.get().size]).toEqual([['Sam is unblocked.'], 0]);
  });

  it('says when it did not work, and leaves them on the list', async () => {
    server.unblockUser.mockRejectedValue(new Error('offline'));
    await open();
    fireEvent.click(button('Unblock Sam'));
    await settled();
    expect(text()).toContain("That didn't work. Try again.");
    expect([button('Unblock Sam').disabled, app.said]).toEqual([false, []]);
  });

  it('says where to block someone while there is nobody', async () => {
    server.blockedUsers.mockResolvedValue([]);
    await open();
    expect(text()).toContain("You haven't blocked anyone");
    expect(text()).toContain('You can block someone from the ⋯ on their profile or on one of their videos.');
  });

  it('waits for a signal before anything changes, but still shows who it is', async () => {
    app.isOffline = true;
    await open();
    expect(button('Unblock Sam').disabled).toBe(true);
    expect(text()).toContain('Connect to unblock someone.');
  });

  it('does not say that nobody is blocked when the list did not load', async () => {
    server.blockedUsers.mockRejectedValue(new Error('broken'));
    await open();
    expect(text()).toBe('could not load');
  });
});
