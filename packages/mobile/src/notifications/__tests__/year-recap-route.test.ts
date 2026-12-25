import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification, NotificationResponse } from 'expo-notifications';

// The year recap push (docs/product/year-recap-push.md): its route on this
// bundle, and what a bundle without the marker check makes of it.

const mocks = vi.hoisted(() => ({
  listenResponse: vi.fn(),
  listenReceived: vi.fn(),
  lastResponse: vi.fn(),
}));
vi.mock('expo-notifications', () => ({
  addNotificationResponseReceivedListener: mocks.listenResponse,
  addNotificationReceivedListener: mocks.listenReceived,
  getLastNotificationResponse: mocks.lastResponse,
}));

/** The data the backend sends (services/year-recap-push/push.ts, yearRecapPushData). */
const yearRecapPush = {
  type: 'follow',
  userId: '',
  notificationType: 'year_recap_ready',
  notificationUuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  recapYear: '2026',
};

function notification(payload: Record<string, unknown>, identifier = 'year-recap'): Notification {
  return { request: { identifier, content: { data: payload } } } as unknown as Notification;
}
function response(payload: Record<string, unknown>, identifier = 'year-recap'): NotificationResponse {
  return { notification: notification(payload, identifier) } as unknown as NotificationResponse;
}

it('opens the referral dashboard on a milestone alert instead of following its legacy carrier', async () => {
  const { resolveNotificationRoute } = await import('../handlers');
  expect(
    resolveNotificationRoute(notification({ type: 'follow', userId: '', notificationType: 'referral_milestone' })),
  ).toEqual({ path: '/referrals' });
});

describe('year recap push route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    mocks.listenResponse.mockReturnValue({ remove: vi.fn() });
    mocks.listenReceived.mockReturnValue({ remove: vi.fn() });
    mocks.lastResponse.mockReturnValue(null);
  });

  it("opens that year's recap story with the flag on", async () => {
    const { resolveNotificationRoute } = await import('../handlers');
    expect(resolveNotificationRoute(notification(yearRecapPush), { profileSummaryEnabled: true })).toEqual({
      path: '/profile-recap',
      params: { year: '2026', source: 'push' },
    });
  });

  it('opens the Profile tab with the flag off', async () => {
    const { resolveNotificationRoute } = await import('../handlers');
    expect(resolveNotificationRoute(notification(yearRecapPush), { profileSummaryEnabled: false })).toEqual({
      path: '/(tabs)/profile',
    });
  });

  it('waits for the flag rather than guessing', async () => {
    const { resolveNotificationRoute } = await import('../handlers');
    expect(resolveNotificationRoute(notification(yearRecapPush))).toBeNull();
  });

  it('drops a year that is not four digits', async () => {
    const { resolveNotificationRoute } = await import('../handlers');
    for (const recapYear of [undefined, 2026, '26', '2026/../x', '']) {
      expect(
        resolveNotificationRoute(notification({ ...yearRecapPush, recapYear }), { profileSummaryEnabled: true }),
      ).toBeNull();
    }
  });

  it('lands an older bundle, which reads only `type`, on the Profile tab', async () => {
    const { resolveNotificationRoute } = await import('../handlers');
    const asAnOldBundleReadsIt = Object.fromEntries(
      Object.entries(yearRecapPush).filter(([key]) => key !== 'notificationType'),
    );
    expect(resolveNotificationRoute(notification(asAnOldBundleReadsIt))).toEqual({
      path: '/(tabs)/profile',
      params: { userId: '' },
    });
  });

  it('keeps a cold-launch tap until the flag resolves, then opens it once', async () => {
    mocks.lastResponse.mockReturnValue(response(yearRecapPush));
    const { setupNotificationHandlers } = await import('../handlers');
    const router = { push: vi.fn() };
    const unresolved = setupNotificationHandlers(router, { canNavigate: true });
    expect(router.push).not.toHaveBeenCalled();
    unresolved();
    const resolved = setupNotificationHandlers(router, { canNavigate: true, profileSummaryEnabled: true });
    resolved();
    setupNotificationHandlers(router, { canNavigate: true, profileSummaryEnabled: true });
    expect(router.push).toHaveBeenCalledOnce();
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/profile-recap',
      params: { year: '2026', source: 'push' },
    });
  });

  it('sends a flag-off tap to the Profile tab once', async () => {
    mocks.lastResponse.mockReturnValue(response(yearRecapPush, 'year-recap-off'));
    const { setupNotificationHandlers } = await import('../handlers');
    const router = { push: vi.fn() };
    setupNotificationHandlers(router, { canNavigate: true, profileSummaryEnabled: false });
    expect(router.push).toHaveBeenCalledOnce();
    expect(router.push).toHaveBeenCalledWith('/(tabs)/profile');
  });
});
