// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  isOffline: false,
  isSameAccount: true,
  told: [] as string[],
  asked: [] as string[],
  answer: true,
  pushed: [] as unknown[],
  reported: [] as unknown[],
}));
/** The server, by the field that is asked for. */
const server = vi.hoisted(() => ({
  profile: vi.fn(),
  gymNoticeReports: vi.fn(),
  resolveGymNoticeReports: vi.fn(),
}));

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const RefreshControl = ({ onRefresh }: { onRefresh: () => void }) => <button onClick={onRefresh}>pull</button>;
  const Alert = { alert: (...words: (string | undefined)[]) => app.told.push(words.slice(0, 2).join(' ')) };
  return { ...reactNative, RefreshControl, Alert };
});
vi.mock('expo-router', () => ({ router: { push: (href: unknown) => app.pushed.push(href) } }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: string }) => <div data-testid="not in a replay">{children}</div>,
}));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ({ isBlocked: false }) }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => app.isSameAccount,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: ({ message }: Error, context: unknown) => app.reported.push(message, context),
}));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables: unknown) => {
      const field = Object.keys(server).find((name) => new RegExp(`\\b${name}\\(`).test(document)) ?? 'profile';
      return { [field]: await server[field as keyof typeof server](variables) };
    },
  }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title, message }: { title: string; message: string }) => {
      app.asked.push(title, message);
      return app.answer;
    },
  useChoose:
    () =>
    async ({ title, message }: { title: string; message?: string }) =>
      void app.told.push([title, message].filter(Boolean).join(' ')),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { gymNoticeReport, gymNoticeReviewItem } from '../../../dev/fixtures/gym-notice-reviews';
import { pageOf, refused, settled, tap, text } from '../../moderation/__tests__/queue-on-screen';
import { GymNoticeReviewScreen } from '../GymNoticeReviewScreen';

let client = new QueryClient();
const choices = () => within(screen.getByRole('group', { name: 'Decide' })).getAllByRole<HTMLButtonElement>('button');

async function open(...items: Parameters<typeof gymNoticeReviewItem>[0][]) {
  if (items.length > 0) {
    server.gymNoticeReports.mockResolvedValue(pageOf(items.map(gymNoticeReviewItem)));
  }
  render(
    <QueryClientProvider client={client}>
      <GymNoticeReviewScreen />
    </QueryClientProvider>,
  );
  await settled();
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, {
    isOffline: false,
    isSameAccount: true,
    told: [],
    asked: [],
    answer: true,
    pushed: [],
    reported: [],
  });
  server.profile.mockResolvedValue({ isAdmin: true });
  server.gymNoticeReports.mockResolvedValue(pageOf([gymNoticeReviewItem()]));
  server.resolveGymNoticeReports.mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(cleanup);

it('is only for an admin, and nobody else asks the server for it', async () => {
  server.profile.mockResolvedValue({ isAdmin: false });
  await open();
  expect(text()).toBe('Only admins can see this.');
  expect(server.gymNoticeReports).not.toHaveBeenCalled();
});

describe('a notice in the queue', () => {
  it('has the gym, the words, who wrote them, and who says what', async () => {
    await open({
      reports: [
        gymNoticeReport({ note: 'It is an advert.' }),
        gymNoticeReport({ id: '2', reporter: null }),
        gymNoticeReport({ id: '3', outcome: 'KEEP' }),
      ],
    });
    expect(text()).toContain('Rock Cellar2 reports · Came in');
    expect(text()).toMatch(/Half price shoes this week only\. Ask at the desk\.[^·]+ · Up now/);
    expect(text()).toContain('Posted by Morgan');
    expect(text()).toContain('Spam · 2SpamIt is an advert.Kim · ');
    expect(text()).toContain('SpamDeleted account');
    expect(text()).toMatch(/Kim · [^·]+ · Left up/);
  });

  it('is never in a session replay: not the words, the notes, nor who reported', async () => {
    await open({ reports: [gymNoticeReport({ note: 'It is an advert.' })] });
    const hidden = screen.getByTestId('not in a replay').textContent ?? '';
    expect(['Half price', 'It is an advert.', 'Kim'].filter((words) => !hidden.includes(words))).toEqual([]);
  });

  it('opens its gym and whoever wrote it over the queue', async () => {
    await open();
    await tap('Rock Cellar');
    await tap('Posted by Morgan');
    expect(app.pushed).toEqual([
      { pathname: '/moderation/gym/[gym]', params: { gym: 'cellar' } },
      { pathname: '/moderation/climber/[userId]', params: { userId: 'morgan' } },
    ]);
  });

  it('leads nowhere from an account that is gone', async () => {
    await open({ author: null });
    expect(text()).toContain('Posted by Deleted account');
    expect(screen.queryByRole('button', { name: /Posted by/ })).toBeNull();
  });

  it('can’t be decided on without a connection', async () => {
    app.isOffline = true;
    await open();
    expect(choices().map(({ textContent, disabled }) => [textContent, disabled])).toEqual([
      ['Remove', true],
      ['Leave up', true],
    ]);
  });
});

describe('an answer', () => {
  it('leaves the notice up without asking, and the card goes with every report on it', async () => {
    await open({ waitingReports: 60 }, { noticeUuid: 'two', gymName: 'Slab Barn' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Leave up' })[0]!);
    await settled();
    expect(app.asked).toEqual([]);
    expect(server.resolveGymNoticeReports).toHaveBeenCalledWith({ noticeUuid: 'one', decision: 'KEEP' });
    expect([text().includes('Rock Cellar'), text().includes('Slab Barn')]).toEqual([false, true]);
    expect(server.gymNoticeReports).toHaveBeenCalledTimes(1);
  });

  it('asks before it removes one, and then everything that shows it asks again', async () => {
    app.answer = false;
    await open();
    client.setQueryData(['gymNotice', 'cellar', 'me'], { notice: null });
    await tap('Remove');
    expect(app.asked).toEqual([
      'Remove this notice?',
      'Climbers at Rock Cellar stop seeing it right away. We don’t tell the gym.',
    ]);
    expect(server.resolveGymNoticeReports).not.toHaveBeenCalled();
    app.answer = true;
    await tap('Remove');
    expect(server.resolveGymNoticeReports).toHaveBeenCalledWith({ noticeUuid: 'one', decision: 'REMOVE' });
    expect(text()).toContain('No notices waiting');
    expect(client.getQueryState(['gymNotice', 'cellar', 'me'])?.isInvalidated).toBe(true);
  });

  it('is for the account that was asked', async () => {
    app.isSameAccount = false;
    await open();
    await tap('Remove');
    expect(server.resolveGymNoticeReports).not.toHaveBeenCalled();
  });

  it('only closes the reports on a notice that isn’t up any more', async () => {
    await open({ isLive: false });
    expect(text()).toContain('Not up any more');
    expect(choices().map(({ textContent }) => textContent)).toEqual(['Close the reports']);
    await tap('Close the reports');
    expect(server.resolveGymNoticeReports).toHaveBeenCalledWith({ noticeUuid: 'one', decision: 'KEEP' });
  });

  it('loads the queue again when another admin was first', async () => {
    server.resolveGymNoticeReports.mockRejectedValue(refused('GYM_NOTICE_REPORTS_CHANGED'));
    await open();
    server.gymNoticeReports.mockResolvedValue(
      pageOf([gymNoticeReviewItem({ noticeUuid: 'two', gymName: 'Slab Barn' })]),
    );
    await tap('Leave up');
    expect(server.gymNoticeReports).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Slab Barn');
    expect(app.told).toEqual(['These reports aren’t waiting any more. Nothing was saved.']);
    expect(app.reported).toEqual([]);
  });

  it('says so when it did not save, and can be tried again', async () => {
    server.resolveGymNoticeReports.mockRejectedValueOnce(refused('INTERNAL_SERVER_ERROR'));
    await open();
    await tap('Leave up');
    expect(text()).toContain('That didn’t save. Try again.');
    await tap('Leave up');
    expect(text()).toContain('No notices waiting');
  });
});
